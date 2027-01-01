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
- Training page (`/train`): anyone with an access code records labelled takes, and can add signs of their own, into Postgres. No account needed; only landmarks and the label are stored. Meant to run on its own VM ([deploy/training-vm](deploy/training-vm/README.md)). A link can ask for certain signs (`/train?signs=GOOD,BAD,NO-SIGN&takes=10`), and `python -m app.takes` shows what has come in ([how to ask somebody](deploy/training-vm/README.md#5-ask-somebody-to-record)). `ml/pull_samples.py` pulls the takes for training.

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

You need Python 3.13 and Node.js 24, the versions it is tested with. The commands are for Windows. On Linux and macOS it is `python3 -m venv .venv` for the first, and `.venv/bin/python` instead of `.venv/Scripts/python`, here and below.

Server (uses a local SQLite file, `server/asigner.db`, unless `DATABASE_URL` is set):

```bash
cd server
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.seed
.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

Web, in a second terminal:

```bash
cd web
npm install
npm run dev
```

Open http://localhost:3000. To practise you have to [sign in](#signing-in).

Browser tests, with the server's Python environment active:

```bash
cd web
npx playwright install chromium   # once
npm run e2e
```

### Signing in

**Without Google**, on your own machine: copy `.env.example` to `.env`, set `DEV_LOGIN=true` in it, start the server again and press "Local sign-in" at the top of the page. It signs in a made-up user, and is there only while `FRONTEND_URL` is localhost.

**With Google:**

1. In Google Cloud Console, create an OAuth client of type "Web application".
2. Add the redirect URI `http://localhost:3000/api/auth/callback`.
3. Copy `.env.example` to `.env`, fill in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a long random `SESSION_SECRET`, and start the server again.

Before a class uses it, sign in once with an account of theirs: a school can block apps for its Google accounts. If Google refuses others than you, look at "Audience" in the Cloud Console: an app in testing may let in only the test users listed there. What else a class needs is in [docs/capacity.md](docs/capacity.md#a-class-on-one-wi-fi).

### Docker

Copy `.env.example` to `.env` first; Compose does not start without it. `docker compose up -d --build` starts Postgres, Ollama, the server and the web app at http://localhost:3000.

- To have sentences made of signs, set `SENTENCE_MODEL=ibm/granite4:1b-q4_K_M` in `.env` and run `docker compose up -d` again, which fetches it (1 GB). It is the best of the [ten that were tried](deploy/site/README.md#the-sentence-model).
- **To put it online**, or to use it from phones, use [deploy/site](deploy/site/README.md): the same with HTTPS, without which browsers give no camera.
- With a proxy of your own instead: it sends `/ws/*` to port 8000 and the rest to port 3000. Give it the time limits that [Caddy has there](deploy/site/Caddyfile). Then, for an address like `https://sign.example.org`, set `FRONTEND_URL=https://sign.example.org` and `NEXT_PUBLIC_WS_URL=wss://sign.example.org` in `.env`, add the redirect URI with that address at Google, and build again.
- If the server does not start or keeps restarting, `docker compose logs server` names the setting that is wrong.
- Everything starts again by itself after a crash, or when the machine starts, unless you stopped it with `docker compose stop`.

The web app needs the address of the API server twice (`API_URL`): when it is built, for passing on `/api`, and when it runs, for the lessons it puts into its pages. Without the second, pages work but show their lessons later.

### Back up

Everything that is not in the repository is in four places: the database, the clips from `/record`, a model you trained, and `.env`. Into a new folder each time, while the app runs but nobody records on `/record`:

```bash
mkdir ../asigner-backup
docker compose exec postgres pg_dump -U asigner -f backup.sql asigner
docker compose cp postgres:backup.sql ../asigner-backup/backup.sql
cp -a server/data/clips server/models/signs.onnx .env ../asigner-backup/
```

The clips belong to the same backup as the database, because a clip names its signer only by an id that is in there (`s…_`, or `u1_…` for accounts from before 2027). Without Docker, stop the server and copy `server/asigner.db` in place of the two lines with `docker`.

**Every day, by itself**, on Linux with Docker, `rsync` and `cron`. Run `crontab -e` as the user you use Docker with, and add this line with your own folders:

```
15 3 * * * /home/you/asigner/deploy/backup.sh /home/you/asigner-backups >> /home/you/asigner-backups.log 2>&1
```

- Run the part before `>>` once by hand first. It ends with "Backup made" and the folder, which is named by the day.
- The newest 14 are kept, and older ones deleted once a new one is complete. Clips that have not changed take no room again. Somebody who deletes their account stays in the backups for those 14 days.
- They are on the same disk as the app. Copy them to another machine now and then, from there: `rsync -aH --delete you@the-server:asigner-backups/ asigner-backups/`. Names, email addresses and your secrets are in them.
- To [restore](#restore-also-on-a-new-machine) one, take its folder as `../asigner-backup` and run `gunzip backup.sql.gz` in it first.

### Update

1. Ask people to stop recording, and back up.
2. Write down what these print. Going back needs both:

   ```bash
   docker compose exec server alembic current
   git rev-parse --short HEAD
   ```

3. Update. The app is away for up to half a minute at the end of this, once everything is built; if a build fails, the old version goes on running.

   ```bash
   git pull
   docker compose up -d --build
   ```

4. http://localhost:3000/api/ready should say `true` twice. Then sign in and practise a sign.

The server migrates the database when it starts (under a second with a million attempts), and the web app waits for it. Everybody stays signed in. Pages open meanwhile connect again by themselves, keep a take that could not be saved, and get the new version when they are reloaded. Not so those from versions before 27 December 2026: practice and translation have to be reloaded, the signs of a sentence that was not finished are gone, and so is a take recorded in those seconds (`/record` then stays at "Saving…" or says that it was not saved).

- Each update leaves about 0.4 GB of the last build behind, more when packages have changed. Once the new version works: `docker image prune -f && docker builder prune -f`.
- A model you trained shows up in git as a change. If `git pull` refuses because of it, move it away, run `git checkout -- server/models/signs.onnx`, pull, and move it back.
- If `git pull` says that you are not on a branch, you went back to an older version before: `git checkout main` first.
- Without Docker, stop the server, `git pull`, run the `pip install`, `alembic upgrade head` and `app.seed` lines above and start it again, then the same for the web app with `npm install`.

### See whether something is wrong

Nobody is told when something breaks, so look about once a week:

```bash
docker compose ps -a
docker compose exec server python -m app.status
```

The first should say "Up" for all but `ollama-pull`, which ends with "Exited (0)", and for how long: a short time means a restart. The second says how old the last daily backup is, how full the disks are, how many learners were active, and whether the database, the sign model and Ollama work, with `LOOK` before what needs you. Without Docker it is `.venv/bin/python -m app.status` in `server/`.

The log says what went wrong and when (in UTC), in one line however many requests it fails, and again after an hour if it goes on. It goes back about a month. Without the lines about each request:

```bash
docker compose logs -t server | grep -vE 'INFO: .*( - "|connection )'
```

| The line begins | What to do |
|---|---|
| Wrong settings … | Correct what it names in `.env` |
| There is no sign model at … | Put the file there, or correct `MODEL_PATH` |
| Ignoring the sign model at … | Replace the file ([below](#training-the-sign-model)) |
| The sentence model … does not work | Start Ollama, or pull the model that `SENTENCE_MODEL` names |
| The disk is full … / The disk of the database is full … | Make room; nothing has to be restarted |
| Every database connection was in use … | `docker compose restart postgres`. If more than a hundred people were there, see [docs/capacity.md](docs/capacity.md) |
| The database does not work or cannot be reached … | Look at `docker compose logs postgres`. "No space left on device": make room, and it starts again within a minute |
| The folder with the clips has not answered … | See to the disk or the machine that `CLIPS_DIR` is on |

"Started server process" again and again, or "Child process … died", means that it crashed. A warning about Authlib and `httpx` at every start means nothing. Anything else is a traceback, and a bug. `docker compose logs web` has "Failed to proxy" for each request that came while the server was away. In the logs are visitors' network addresses, but no names, email addresses or sentences.

### Go back to an older version

An older version does not start on a database that a newer one has migrated ("Can't locate revision identified by ..."). So undo the migrations first, **while the newer code is still checked out**, down to the revision you wrote down (`a3bd5d901aad` is the one of the versions before 27 December 2026):

```bash
docker compose stop web server
docker compose run --rm server alembic downgrade a3bd5d901aad
git checkout <the version you wrote down>
docker compose up -d --build
```

Without Docker it is `python -m alembic downgrade a3bd5d901aad` in `server/`, before the `git checkout`, and then the steps of an update.

- Kept: accounts, progress, attempts, translations, takes, clips, the model, and who is signed in.
- Lost for good: what the sign model read in each attempt (`read_as`) and people's corrections of past translations.
- Versions from before 29 December 2026 do not know which sessions were ended: a copy of a cookie works there again for the rest of its 14 days, unless you set a new `SESSION_SECRET`.
- Pages open meanwhile have to be reloaded: newer ones cannot practise or translate with an older server. For the same reason go back with both the server and the web app.
- To update again later, `git checkout main` first.

### Restore, also on a new machine

Clone the repository, and in it put everything back **before the server starts for the first time**:

```bash
cp ../asigner-backup/.env .
cp ../asigner-backup/signs.onnx server/models/
rm -r server/data/clips
cp -a ../asigner-backup/clips server/data/
docker compose up -d --wait postgres
docker compose cp ../asigner-backup/backup.sql postgres:backup.sql
docker compose exec postgres psql -U asigner -v ON_ERROR_STOP=1 --single-transaction -f backup.sql asigner
docker compose up -d --build
```

The server then migrates a backup from an older version by itself. If `psql` says that something already exists, the database is not empty, and nothing was loaded. To replace what is there, run this first and then everything above again:

```bash
docker compose stop web server
docker compose exec postgres dropdb -U asigner asigner
docker compose exec postgres createdb -U asigner asigner
```

- Whoever has signed in since the backup signs in again. Whoever was signed in when it was made is so again, for the rest of their 14 days, even if they signed out since. If somebody signed out because of a lost or shared device, set a new `SESSION_SECRET`: it signs everybody out.
- To go on with a version from before 29 December 2026, always set a new `SESSION_SECRET`. The numbers of accounts made after the backup are given out again, and those versions would let a browser that was signed in to one of them into somebody else's account.
- The `rm` is there because clips newer than the backup may belong to nobody in it, and could then not be deleted in the app.
- On a new machine with another address, see [Docker](#docker).
- With a new, empty database the clips in the repository (`u1`) belong to nobody. Training uses them all the same.

## Training the sign model

1. [Sign in](#signing-in).
2. Open `/record` and record takes for each sign. The signs that need takes most come first, and "Keep going" records one take after another without touching the keyboard. Aim for 25 per sign, and vary distance, position and hand angle. Have your hand in view before the countdown ends: a take with no hand for more than half of it is not saved unless you ask for it. `/record/clips` marks such clips from before. Clips are saved under `server/data/clips/`.
3. Train and export:

```bash
cd ml
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
.venv/Scripts/python train.py
```

Training (`train.py` and `pretrain.py`) uses a GPU whenever PyTorch can see one, and the CPU otherwise; it prints which at the start. In order: CUDA (NVIDIA, or AMD on a [ROCm build](https://pytorch.org/get-started/locally/), which PyTorch also reports as `cuda`), XPU (Intel Arc and Core Ultra graphics, on an [XPU build](https://pytorch.org/docs/stable/notes/get_start_xpu.html)), then MPS (Apple Silicon). Each needs the matching PyTorch build; the default one sees only the CPU (and MPS on a Mac). Integrated GPUs other than Intel Core Ultra's are mostly not supported by these builds. For an NVIDIA GPU, install a CUDA build of PyTorch instead (leave out `--extra-index-url ...cpu`, or follow [pytorch.org](https://pytorch.org/get-started/locally/)); `python -c "import torch; print(torch.cuda.is_available())"` should print `True`. On an Apple Silicon Mac the standard macOS build already includes MPS (`torch.backends.mps.is_available()` should print `True`); if an operation is missing there, set `PYTORCH_ENABLE_MPS_FALLBACK=1` to run it on the CPU. For a model this small a GPU may not be much faster, since augmentation runs on the CPU either way. The exported model always runs on the CPU, as the server does: GPU inference was tried and was slower for this model.

To train on takes from the training page as well, pull them first (see [deploy/training-vm](deploy/training-vm/README.md#6-train), which also says whom to test on) and pass both folders: `train.py --clips ../server/data/clips data/collected`. Locally, `/train` works without an access code; anywhere else set `TRAINING_ACCESS_CODE`. To pull and train in a container on an NVIDIA GPU instead, see [deploy/trainer](deploy/trainer/README.md).

![Training, evaluation and serving pipeline](docs/figures/fig2_training.png)

This writes `server/models/signs.onnx` (one file, with the labels and pass score inside it), which the server loads without a restart, plus accuracy and a confusion matrix under `ml/runs/`. With clips from one person only, the reported accuracy is optimistic; record a second person to get an honest number. With more than one, a whole person is held out to test on: whoever has the fewest clips of those with at least 30, once there are two such people. The accuracy covers only the signs they recorded, and a sign that nobody else recorded is not learnt, which a warning then says. `--test-signer u2` holds out somebody else; the id is the start of the clips' file names, and one that no clip has holds out nobody.

**It replaces the installed model, even with a worse one.** The new model knows only the signs in the folders it was given. The installed one has its letters from [many signers](#letters-from-many-signers-optional), whose clips are not in the repository, so training on your own clips alone makes letters much weaker. To look first, write it elsewhere and install it when its report is good:

```bash
.venv/Scripts/python train.py --out ../server/models/new.onnx
cd ../server/models
cp signs.onnx old.onnx
mv new.onnx signs.onnx
```

- Move or rename the file into place. While a copy is under way there is only half a model.
- `/api/ready` then says `"model": true`. If it says `false`, the file cannot be used, and nothing is scored or translated until it is replaced: the server does not fall back to the old model. Its log says why, after "Ignoring the sign model".
- Practice, reviews and translations that are open go on with the old model until the page is reloaded.
- Progress on signs that the new model does not know is kept, and their reviews wait.
- To go back, rename `old.onnx` to `signs.onnx`, or get the one in the repository with `git checkout -- server/models/signs.onnx`.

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
