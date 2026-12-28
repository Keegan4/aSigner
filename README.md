# aSigner

Learn Singapore Sign Language (SgSL) by signing to your camera and getting live feedback. A student portfolio project, not a substitute for learning from Deaf instructors.

## Status

Built so far:

- FastAPI server: Google sign-in, session cookie, lessons API, translation history API, a copy of your data and account deletion, authenticated WebSocket.
- Database schema and migrations (users, signs, lessons, attempts, progress, translations).
- Next.js app: home page with lessons, camera check page with hand, body and face tracking. It can be put on a phone's home screen; it needs a connection there as well.
- Landmark frame format (256 floats per frame) and the shared normaliser.
- Practice scoring over a WebSocket, spaced repetition and a progress API.
- Lesson, practice, quiz, review and progress screens, and a search for a sign by its name on the home page. Progress includes the last two weeks of attempts and the signs recognised least often, which can be practised in one go.
- Translator: live sign segmentation over a WebSocket, local Ollama sentence layer with a plain-gloss fallback, and a history page with delete and speech.
- Video translator (`/translate/video`): translate a recorded video instead of the live camera, with every model window's top guesses shown and downloadable as JSON. A debugging aid for the model. The video is tracked in the browser; only landmarks and their video times are sent, and sentences are only saved when asked.

- Training page (`/train`): anyone with an access code records labelled takes, and can add signs of their own, into Postgres. No account needed; only landmarks and the label are stored. Meant to run on its own VM ([deploy/training-vm](deploy/training-vm/README.md)); `ml/pull_samples.py` pulls the takes for training.

- A trained sign model (`server/models/signs.onnx`): the letters A–Z and 8 words (BAD, FRIEND, GOOD, HELP, NAME, NO, PLEASE, YES). Its own report, stored in the file, gives 94% top-1 on 4,553 held-out clips.

Its limits:

- 16 of the 24 basic words are not learnt, so they can be opened but not scored.
- Nearly all of that 94% is letters, by people the model never saw, from Google's ASL fingerspelling data ([below](#letters-from-many-signers-optional)). No SgSL signer has tested them. P (71%) and Q (78%) are the weakest.
- The 8 words come from one signer, with 9 to 21 training clips each. They were tested on 2 to 5 clips each by that same signer, so their score says little about anyone else.
- "No sign" has 12 training clips, and 1 of its 3 held-out clips was read correctly. The translator depends on it most.

## How it works

```
Browser: camera -> MediaPipe hands + pose + face -> 1 KB landmark frame
   | WebSocket                      | REST via Next.js proxy (/api)
FastAPI: normalise -> sign model -> scoring / captions -> Postgres
```

![Landmark pipeline and SignNet architecture](docs/figures/fig1_architecture.png)

Video never leaves the browser. Only landmark coordinates are sent. Progress and past translations are stored as text. Training clips recorded on `/record` are stored as landmark coordinates (no video) until you delete them or your account. `/record/clips` (linked from `/record` and `/account`) lists them by sign, replays the points as a drawing and deletes one clip or all of a sign. `/account` (follow your name in the header) shows how much is stored, downloads it as one JSON file (without the clips' coordinates) and deletes the account with all of it. Takes from `/train` are anonymous, so they are not part of an account and stay.

## Run locally

Server (uses a local SQLite file unless `DATABASE_URL` is set):

```bash
cd server
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.seed
.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

Web:

```bash
cd web
npm install
npm run dev
```

Open http://localhost:3000.

Browser tests, with the server's Python environment active:

```bash
cd web
npx playwright install chromium   # once
npm run e2e
```

### Google sign-in

1. In Google Cloud Console, create an OAuth client of type "Web application".
2. Add the redirect URI `http://localhost:3000/api/auth/callback`.
3. Copy `.env.example` to `.env` and fill in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a long random `SESSION_SECRET`.

### Docker

`docker compose up --build` starts Postgres, Ollama, the server and the web app. The `ollama` service has not been run yet.

The web app needs the address of the API server twice (`API_URL`): when it is built, for passing on `/api`, and when it runs, for the lessons it puts into its pages. Without the second, pages work but show their lessons later.

## Training the sign model

1. Add `DEV_LOGIN=true` to `.env` to sign in locally without Google (ignored unless `FRONTEND_URL` is localhost), or set up Google sign-in.
2. Open `/record` and record takes for each sign. The signs that need takes most come first, and "Keep going" records one take after another without touching the keyboard. Aim for 25 per sign, and vary distance, position and hand angle. Clips are saved under `server/data/clips/`.
3. Train and export:

```bash
cd ml
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
.venv/Scripts/python train.py
```

Training (`train.py` and `pretrain.py`) uses a GPU whenever PyTorch can see one, and the CPU otherwise; it prints which at the start. In order: CUDA (NVIDIA, or AMD on a [ROCm build](https://pytorch.org/get-started/locally/), which PyTorch also reports as `cuda`), XPU (Intel Arc and Core Ultra graphics, on an [XPU build](https://pytorch.org/docs/stable/notes/get_start_xpu.html)), then MPS (Apple Silicon). Each needs the matching PyTorch build; the default one sees only the CPU (and MPS on a Mac). Integrated GPUs other than Intel Core Ultra's are mostly not supported by these builds. For an NVIDIA GPU, install a CUDA build of PyTorch instead (leave out `--extra-index-url ...cpu`, or follow [pytorch.org](https://pytorch.org/get-started/locally/)); `python -c "import torch; print(torch.cuda.is_available())"` should print `True`. On an Apple Silicon Mac the standard macOS build already includes MPS (`torch.backends.mps.is_available()` should print `True`); if an operation is missing there, set `PYTORCH_ENABLE_MPS_FALLBACK=1` to run it on the CPU. For a model this small a GPU may not be much faster, since augmentation runs on the CPU either way. The exported model always runs on the CPU, as the server does: GPU inference was tried and was slower for this model.

To train on takes from the training page as well, pull them first (see [deploy/training-vm](deploy/training-vm/README.md#pull-the-data-for-training)) and pass both folders: `train.py --clips ../server/data/clips data/collected`. Locally, `/train` works without an access code; anywhere else set `TRAINING_ACCESS_CODE`. To pull and train in a container on an NVIDIA GPU instead, see [deploy/trainer](deploy/trainer/README.md).

![Training, evaluation and serving pipeline](docs/figures/fig2_training.png)

This writes `server/models/signs.onnx` (one file, with the labels and pass score inside it), which the server loads without a restart, plus accuracy and a confusion matrix under `ml/runs/`. With clips from one person only, the reported accuracy is optimistic; record a second person to get an honest number.

The model is only ever shown one second of signing: a take on `/record` or `/train` and a practice attempt last one second, and the translator shows it the last second of the stream. Training matches. Each epoch, every clip gives one one-second window from anywhere in it (clips recorded as two-second takes are cut down; the window's length in frames follows the rate the clip was tracked at), and three in ten of those windows run across the join between two clips and take the label of whichever sign fills at least 60% of them, or no-sign when neither does. The length is `WINDOW_SECONDS` in `server/app/recognition/features.py`, which the translator and training import; `CLIP_SECONDS` in `web/src/lib/tracking/features.ts` is the copy the recorder, the training page and practice all use, and must match it. The report gives two figures: `top1` on the middle second of each held-out clip, as practice would send it, and `window_top1` on every one-second window of them, half a second apart, as the translator would.

The model takes 32 frames of 388 features: the original 382 normalised values plus six validity flags for left/right hand shape, left/right hand placement, pose and face/head. These flags are inferred from existing recordings; the browser's 256-value frame format is unchanged. Face presence is inferred from nonzero face/head values, so a completely neutral face cannot be distinguished from missing face tracking.

Separate left-hand, right-hand, pose and face/head encoders turn positions, frame differences and validity flags into 120, 120, 40 and 40 dimensions. Hands carry most of a sign, so they get the most room. Each encoder has two layers, applied to each frame on its own: the first halves the input size, the second brings it to the region's width (`Linear → GELU → Linear → GELU → LayerNorm`). Hands go 256 → 128 → 120, pose 152 → 76 → 40 and face/head 112 → 56 → 40. Differences are zero for the first frame and whenever either adjacent observation is invalid, preventing tracking loss/recovery from appearing as motion. They describe motion over resampled clip time, not physical velocity. Entirely missing regions use learned embeddings. The four outputs are concatenated into 320 dimensions and processed by a residual temporal convolution (depthwise kernel 3, then a pointwise projection).

The model then prepends a learned classification token and adds learned positional embeddings. Two Transformer encoder layers, each with 20 attention heads (16 dimensions per head), let every token attend to the entire clip. The classification token's output passes through layer normalisation and a three-layer classifier (`320 → 320 → 160 → labels`, including the no-sign class). Each hidden classifier layer uses batch normalisation, GELU and dropout. All dropout probabilities are 0.1. Training requires at least two clips after the signer split; inference accepts a single clip using the saved batch-normalisation statistics.

There are `2,037,668 + 161 × C` trainable parameters, where `C` includes the no-sign class (2,053,929 for 100 signs plus no-sign). Existing recordings remain usable, but models exported for the previous 382-feature input must be retrained and re-exported; the server rejects them at load time. Checkpoints from `pretrain.py` made before the region encoders had two layers and uneven widths no longer fit; run `pretrain.py` again.

Vector versions of both figures (PDF and SVG), with LaTeX captions, are in [`docs/figures/`](docs/figures/).

### Pretraining on public data (optional)

With few clips of your own, the model can start from weights learned on public landmark data. None of it is SgSL:

| Dataset | What it is | Licence |
|---|---|---|
| [ASLNow!](https://huggingface.co/datasets/sid220/asl-now-fingerspelling) | 2,122 single-frame hand samples of the ASL letters A to Z: still hands, no body or movement | MIT |
| [CASL-W60](https://huggingface.co/datasets/luciayen/CASL-W60-Landmarks) (optional) | 5,889 videos of 60 Central African Sign Language signs: pose and both hands over 64 frames, with the dataset's own train/test split | MIT |
| [WLASL landmarks](https://huggingface.co/datasets/Kibalama/poseformer-sign-language) (optional) | 11,980 videos of 2,000 ASL words: pose and both hands, up to 150 frames | [C-UDA](https://github.com/dxli94/WLASL): academic, non-commercial use only |
| [asl-signs](https://www.kaggle.com/competitions/asl-signs) (optional) | About 94,000 clips of 250 ASL signs by 21 signers, as MediaPipe Holistic landmarks (`asl_signs.py`) | Kaggle competition rules; accept them on Kaggle first |
| [ASL Fingerspelling](https://www.kaggle.com/competitions/asl-fingerspelling) (optional) | Fingerspelled phrases by 93 Deaf signers in its main training set, as MediaPipe Holistic landmarks; cut into one-second A–Z letter clips (see below) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), © Google; accept the competition rules on Kaggle first |

```bash
cd ml
git clone https://huggingface.co/datasets/sid220/asl-now-fingerspelling data/public/asl-now-fingerspelling
mkdir -p data/public/casl-w60/data data/public/wlasl-landmarks/data
for f in train test; do curl -L -o data/public/casl-w60/data/$f-00000-of-00001.parquet https://huggingface.co/datasets/luciayen/CASL-W60-Landmarks/resolve/main/data/$f-00000-of-00001.parquet; done
for i in 0 1 2 3; do curl -L -o data/public/wlasl-landmarks/data/train-0000$i-of-00004.parquet https://huggingface.co/datasets/Kibalama/poseformer-sign-language/resolve/main/data/train-0000$i-of-00004.parquet; done
python pretrain.py --epochs 100
python plot_pretrain.py
python train.py --init runs/pretrained.pt
```

`pretrain.py` uses CASL-W60 and WLASL when their parquet files are there. It saves loss and macro-F1 for every epoch in `runs/pretrained.json`, and `plot_pretrain.py` (needs `pip install matplotlib`) draws them. Neither video set has the face blendshapes the app uses, so the face counts as not tracked. WLASL's points are in an undocumented order. `public_data.py` explains how they were mapped and how its 9 pose points are filled out to the app's 25. Labels get `casl:` and `wlasl:` prefixes so they never collide with SgSL glosses. When `train.py` starts from the checkpoint, it keeps the learned layers, and labels the checkpoint never saw get a fresh output row. The checkpoint is never served, and a model started this way records it in its training details. Because WLASL is for non-commercial use only, a checkpoint pretrained with it is for academic use; leave out `data/public/wlasl-landmarks` to train without it.

### Letters from many signers (optional)

The clips recorded in the app come from essentially one signer, so letter accuracy on new people cannot be measured from them. Kaggle's Google ASL Fingerspelling data has phrases (addresses, URLs, phone numbers, sentences) fingerspelled by 93 Deaf signers (in the main training set). The SgSL manual alphabet matches the ASL one-handed alphabet (checked against the [SgSL Sign Bank chart](https://blogs.ntu.edu.sg/sgslsignbank/alphabet/)), so its letters can teach the A–Z rows directly. The data says which phrase was spelled, not when each letter was made, so letters are found first:

```bash
cd ml
python fingerspelling.py fetch          # download, convert and delete one 1.6 GB file at a time (102 GB in all)
python fingerspelling.py check          # layout and frame-rate checks
python spell_ctc.py features            # normalise every frame once
python spell_ctc.py train               # CTC phrase-to-letters model; prints validation character error rate
python spell_ctc.py align               # place every letter in time (Viterbi forced alignment)
python letter_clips.py                  # one-second clips under data/public/fingerspelling-letters/{train,test}
python pretrain.py --epochs 200         # picks the letters up from there
python train.py --init runs/pretrained.pt --clips ../server/data/clips data/public/fingerspelling-letters/train \
    --test-clips data/public/fingerspelling-letters/test
```

`fetch` keeps hands and pose only (`fingerspelling.py`), and refuses a file whose y and z values are its x values shifted along, as in the same recordings' FSboard release, whose landmarks are broken that way. The speller (`spell_ctc.py`) reads the app's own normalised frames and outputs a–z, a blank, and one token for anything else. CTC tends to mark a letter on a single frame, so a letter's stretch runs halfway to its neighbours. In that stretch `letter_clips.py` takes the few frames where the signing hand's shape changes least and holds them for one second, as ASLNow!'s still hands are. J and Z keep their whole movement. Letters the speller was unsure of are skipped. Clips are capped per letter and per signer, because E, A and O are far more common than Q, Z and J. Whole participants are held out (`fingerspelling.participant_split`): a few for the speller's validation, and a tenth whose letters land in `test/` and are never trained on. `pretrain.py` and `train.py --test-clips` score those, which gives a letter accuracy on people the model never saw. A model trained with them still counts its signers per sign, so words recorded by one person keep the one-signer caution in the app.

The letter clips are derived from the "Google - American Sign Language Fingerspelling Recognition" data by Google, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); they were cut into single letters and resampled. A model trained on them should carry that attribution.

For asl-signs, `python asl_signs.py extract asl-signs.zip` unpacks only the clips pretraining reads (100 per sign, plus spares), so the 40 GB archive can be deleted afterwards. Its clips are mostly portrait phone video, so x is narrowed (`asl_signs.X_SCALE`, measured from body proportions) to match the app's 640×480 camera.

### Ablation: the temporal convolution

To check whether the residual temporal convolution earns its place, train with and without it on several seeds:

```bash
cd ml
python ablate.py --seeds 0 1 2 3 4
```

Both runs of a seed share the same split and augmented clips, so their difference shows the block's effect, and the spread across seeds shows how much accuracy moves by chance. It prints mean ± standard deviation of top-1 and top-5 for each version and for the paired difference, and writes `ablation.json` under `ml/runs/ablation-<time>/`. Models are trained in a scratch folder, so the served model is not replaced. `train.py --no-temporal-conv` trains a single model without the block.

On the ASLNow! fingerspelling data (converted to clips; 5 seeds, 80 epochs, 413 test clips), the block was slightly better on every seed:

| | top-1 | top-5 |
|---|---|---|
| with temporal conv | 94.6% ± 1.1% | 99.6% ± 0.3% |
| without temporal conv | 93.8% ± 1.1% | 99.5% ± 0.5% |
| paired difference | +0.8% ± 0.4% | +0.1% ± 0.3% |

Those clips are a single still frame repeated, from one signer, so they contain no motion and the split is optimistic. The gain there most likely comes from smoothing per-frame augmentation noise and from the extra 104,640 parameters, not from motion. Whether the block helps on real SgSL signs needs the same run on recorded clips with a second signer held out.

## Tests

```bash
cd server
.venv/Scripts/python -m pytest
```

To check the ML architecture and ONNX export without running training or optimizer steps, run from the repository root with the ML dependencies installed:

```bash
python -m pytest -q ml/test_train.py -k 'not train_exports and not training_ and not report_names'
```

## Data and credit

Sign references follow the [SgSL Sign Bank](https://blogs.ntu.edu.sg/sgslsignbank/) (copyright The Singapore Association for the Deaf). No Sign Bank media is included in this repository. Lesson descriptions are intentionally empty until they have been reviewed by an SgSL signer.
