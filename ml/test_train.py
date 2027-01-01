"""Checks the pipeline end to end on made-up clips. Says nothing about real accuracy."""
import os

import numpy as np
import pytest
import torch

import data
from data import (
    Clip, augment, close_pool, live_windows, load_clips, middle_window, mirror, to_model_input, window,
    window_frames,
)
from train import (
    RegionEncoder, SignNet, clip_kind, clip_source, export, pick_device, probabilities, split, threshold_curve, train,
    training_batch,
)

from app.recognition.features import (
    CLIP_FRAMES, COORDINATE_SIZE, FRAME_SIZE, IDLE_LABEL, LEFT_HAND, NORMALISED_PARTS,
    NORMALISED_SIZE, POSE, PRESENCE, RIGHT_HAND,
)
from app.recognition.onnx_recogniser import load_recogniser


def fake_clip(rng, label_index: int, frames: int = 50) -> np.ndarray:
    """A right hand whose shape depends on the label, with a body, jittered per clip."""
    shape = np.random.default_rng(100 + label_index).uniform(0.4, 0.6, 63)
    clip = np.zeros((frames, FRAME_SIZE), dtype=np.float32)
    clip[:, RIGHT_HAND:POSE] = shape + rng.normal(0, 0.004, (frames, 63))
    clip[:, POSE:POSE + 75] = np.random.default_rng(7).uniform(0.3, 0.7, 75)
    return clip


def write_clips(folder, signers=("u1", "u2"), per_sign=12, counts=None):
    rng = np.random.default_rng(0)
    for index, label in enumerate("ABC"):
        (folder / label).mkdir(parents=True)
        for signer in signers:
            for n in range((counts or {}).get(label, per_sign)):
                np.savez_compressed(folder / label / f"{signer}_{n}.npz", frames=fake_clip(rng, index),
                                    label=label, signer=signer, fps=np.float32(25))


def test_mirror_swaps_hands_and_is_its_own_inverse():
    clip = fake_clip(np.random.default_rng(1), 0)
    flipped = mirror(clip)
    assert not flipped[:, RIGHT_HAND:POSE].any()  # the right hand became the left
    assert flipped[:, LEFT_HAND:RIGHT_HAND].any()
    assert np.allclose(mirror(flipped), clip, atol=1e-6)


def test_augment_keeps_missing_parts_missing():
    rng = np.random.default_rng(2)
    clip = fake_clip(rng, 1)
    for _ in range(20):
        out = augment(clip, rng)
        assert out.shape[1] == FRAME_SIZE and len(out) >= 2
        # Only one hand was recorded, so exactly one hand may be present afterwards.
        assert out[:, LEFT_HAND:RIGHT_HAND].any() != out[:, RIGHT_HAND:POSE].any()
        assert to_model_input(out).shape == (CLIP_FRAMES, NORMALISED_SIZE)


def test_signnet_backpropagates_through_cls_positions_and_every_frame():
    torch.manual_seed(0)
    model = SignNet(classes=4).eval()
    clips = torch.randn(4, CLIP_FRAMES, NORMALISED_SIZE)
    clips[..., PRESENCE] = 1
    clips.requires_grad_()
    logits = model(clips)
    assert logits.shape == (4, 4)
    torch.nn.functional.cross_entropy(logits, torch.arange(4)).backward()

    for gradient in (model.cls_token.grad, model.positions.grad, clips.grad):
        assert gradient is not None and torch.isfinite(gradient).all()
        assert gradient.abs().sum() > 0
    # Classification can depend on distant frames, including the first and last.
    assert (clips.grad.abs().sum(dim=2) > 0).all()
    for region in model.regions:
        assert region.encoder[0].weight.grad.abs().sum() > 0


def test_signnet_distinguishes_frame_order_using_positions():
    torch.manual_seed(1)
    model = SignNet(classes=4).eval()
    clip = torch.randn(1, CLIP_FRAMES, NORMALISED_SIZE)
    clip[..., PRESENCE] = 1
    with torch.no_grad():
        original = model(clip)
        assert not torch.allclose(original, model(clip.flip(1)), atol=1e-6)
        model.positions.zero_()
        assert not torch.allclose(original, model(clip), atol=1e-6)


def test_motion_ignores_tracking_loss_recovery_and_first_frame():
    region = RegionEncoder((4,), 80)
    clip = torch.zeros(1, 5, NORMALISED_SIZE)
    clip[0, :, NORMALISED_PARTS[4]] = torch.tensor([1., 3., 100., 9., 10.])[:, None]
    clip[0, :, COORDINATE_SIZE + 4] = torch.tensor([1., 1., 0., 1., 1.])
    features, flags = region.inputs(clip)
    torch.testing.assert_close(features[0, :, 0], torch.tensor([1., 3., 0., 9., 10.]))
    expected = torch.tensor([0., 2., 0., 0., 1.])[:, None].expand(-1, 75)
    torch.testing.assert_close(features[0, :, 75:150], expected)
    torch.testing.assert_close(features[0, :, -1], torch.tensor([0., 1., 0., 0., 1.]))
    stationary = clip[:, :1].expand(-1, 5, -1)
    assert not region.inputs(stationary)[0][..., 75:150].any()


def test_hand_encoder_groups_shape_and_placement_without_the_other_hand():
    clip = torch.zeros(1, 2, NORMALISED_SIZE)
    clip[..., NORMALISED_PARTS[0]] = 2
    clip[..., NORMALISED_PARTS[1]] = 100
    clip[..., NORMALISED_PARTS[2]] = 3
    clip[..., NORMALISED_PARTS[3]] = 200
    clip[..., PRESENCE] = 1
    features, flags = RegionEncoder((0, 2), 80).inputs(clip)
    assert features.shape == (1, 2, 256)
    assert (features[..., :63] == 2).all()
    assert (features[..., 63:126] == 3).all()
    assert not features[..., 126:252].any()  # stationary, including the first frame
    assert (flags == 1).all()


def test_region_encoders_halve_their_input_then_give_hands_the_most_room():
    expected = [(256, 128, 120), (256, 128, 120), (152, 76, 40), (112, 56, 40)]
    for region, (inputs, hidden, width) in zip(SignNet(classes=4).regions, expected):
        linears = [m for m in region.encoder if isinstance(m, torch.nn.Linear)]
        assert [(m.in_features, m.out_features) for m in linears] == [(inputs, hidden), (hidden, width)]
        assert region.missing.shape == (width,)


def test_parameter_count_matches_the_readme():
    for classes in (2, 101):
        model = SignNet(classes)
        trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
        assert trainable == 2_037_668 + 161 * classes


def test_missing_regions_are_finite_and_ignore_invalid_coordinates():
    torch.manual_seed(3)
    model = SignNet(classes=4).eval()
    clip = torch.randn(1, CLIP_FRAMES, NORMALISED_SIZE)
    clip[..., PRESENCE] = 0
    logits = model(clip)
    assert torch.isfinite(logits).all()
    torch.testing.assert_close(logits, model(torch.zeros_like(clip)))
    logits.sum().backward()
    for region in model.regions:
        assert region.missing.grad is not None and region.missing.grad.abs().sum() > 0


def test_attention_export_matches_pytorch_on_different_clips(tmp_path):
    torch.manual_seed(2)
    model = SignNet(classes=4).eval()
    # Non-default saved statistics exercise BatchNorm export without training.
    with torch.no_grad():
        for layer in model.modules():
            if isinstance(layer, torch.nn.BatchNorm1d):
                layer.running_mean.fill_(0.2)
                layer.running_var.fill_(0.8)
    rng = np.random.default_rng(2)
    probe = rng.normal(size=(CLIP_FRAMES, NORMALISED_SIZE)).astype(np.float32)
    probe[:, PRESENCE] = 1
    partial = probe.copy()
    partial[:, COORDINATE_SIZE] = 0
    partial[10:20, COORDINATE_SIZE + 1:] = 0
    lost = probe.copy()
    lost[10:20] = 0
    out = tmp_path / "signs.onnx"
    export(model, out, ["A", "B", "C", "_idle"], None, probe)
    recogniser = load_recogniser(str(out))
    for clip in (probe, probe[::-1].copy(), np.zeros_like(probe), partial, lost):
        with torch.no_grad():
            expected = torch.softmax(model(torch.from_numpy(clip)[None]), dim=1)[0].numpy()
        np.testing.assert_allclose(recogniser.predict(clip), expected, atol=1e-4)


def test_train_exports_a_model_the_server_can_load(tmp_path):
    write_clips(tmp_path / "clips")
    out = tmp_path / "models" / "signs.onnx"
    report = train(tmp_path / "clips", out, epochs=30, seed=0, test_signer="u2", runs=tmp_path / "runs")

    assert report["labels"] == ["A", "B", "C", "_idle"]  # no-sign is always a class
    assert "u2 held out" in report["split"]
    assert report["signs_without_test_clips"] == []
    assert report["top1"] > 0.9  # the made-up signs are easy to tell apart
    assert report["window_top1"] > 0.9 and report["windows"] == 36 * 2  # and so is every one-second window of them
    assert len(report["threshold_curve"]) == 14
    assert 0.5 <= report["pass_score"] <= 0.95  # 36 held-out clips is enough to choose one
    chosen = next(row for row in report["threshold_curve"] if row["pass_score"] == report["pass_score"])
    assert chosen["false_accept"] <= 0.05 or report["pass_score"] == 0.95

    # One file, nothing left half-written beside it.
    assert [p.name for p in out.parent.iterdir()] == ["signs.onnx"]
    recogniser = load_recogniser(str(out))
    assert recogniser.labels == ["A", "B", "C", "_idle"]
    assert recogniser.pass_score == report["pass_score"]
    assert recogniser.info == report["info"]
    assert recogniser.info["clips"] == 36 and recogniser.info["signers"] == 1  # u1 only; u2 was held out
    assert recogniser.info["test_clips"] == 36 and recogniser.info["untested_signs"] == 0
    assert recogniser.info["top1"] == report["top1"]
    signs = recogniser.info["signs"]
    assert list(signs) == ["A", "B", "C", "_idle"]
    assert sum(s["clips"] for s in signs.values()) == 36
    assert sum(s["test_clips"] for s in signs.values()) == 36
    tested = [s for s in signs.values() if s["test_clips"]]
    assert all(0 <= s["top1"] <= 1 for s in tested)
    assert all(s["top1"] is None for s in signs.values() if not s["test_clips"])
    # The per-sign accuracies weighted by held-out clips add up to the overall one.
    assert abs(sum(s["top1"] * s["test_clips"] for s in tested) / 36 - report["top1"]) < 1e-9
    probabilities = recogniser.predict(to_model_input(fake_clip(np.random.default_rng(3), 2)))
    assert recogniser.labels[int(probabilities.argmax())] == "C"
    assert list((tmp_path / "runs").glob("*/confusion.csv"))


@pytest.mark.parametrize("cuda, xpu, mps, expected", [
    (True, True, True, "cuda"), (False, True, True, "xpu"), (False, False, True, "mps"), (False, False, False, "cpu"),
])
def test_device_is_a_gpu_whenever_pytorch_sees_one(monkeypatch, cuda, xpu, mps, expected):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: cuda)
    monkeypatch.setattr(torch.xpu, "is_available", lambda: xpu)
    monkeypatch.setattr(torch.backends.mps, "is_available", lambda: mps)
    assert pick_device() == torch.device(expected)


@pytest.mark.skipif(pick_device().type == "cpu", reason="needs a GPU PyTorch can use")
def test_training_on_the_gpu_exports_a_cpu_model_the_server_can_load(tmp_path):
    write_clips(tmp_path / "clips", per_sign=6)
    out = tmp_path / "signs.onnx"
    train(tmp_path / "clips", out, epochs=2, seed=0, test_signer="u2", runs=tmp_path / "runs")
    assert load_recogniser(str(out)).labels == ["A", "B", "C", "_idle"]


def test_probabilities_come_back_on_the_cpu_from_any_device():
    torch.manual_seed(0)
    model = SignNet(classes=3).to(pick_device())
    rng = np.random.default_rng(0)
    probs = probabilities(model, [Clip(fake_clip(rng, 0), "A", "u1"), Clip(fake_clip(rng, 1), "B", "u1")])
    assert isinstance(probs, np.ndarray) and probs.shape == (2, 3)
    np.testing.assert_allclose(probs.sum(axis=1), 1.0, atol=1e-5)


def test_training_does_not_leave_a_singleton_batch(tmp_path):
    # A conventional split into batches of 64 would leave BatchNorm one clip.
    write_clips(tmp_path / "clips", counts={"A": 21, "B": 22, "C": 22})
    out = tmp_path / "signs.onnx"
    report = train(tmp_path / "clips", out, epochs=1, seed=0, test_signer="u2", runs=tmp_path / "runs")
    assert report["clips"] == 130 and report["test_clips"] == 65
    assert load_recogniser(str(out)).labels == report["labels"]


def test_training_explains_when_batchnorm_has_only_one_training_clip(tmp_path):
    folder = tmp_path / "clips"
    write_clips(folder, per_sign=1)
    (folder / "B" / "u1_0.npz").unlink()
    (folder / "C" / "u1_0.npz").unlink()
    with pytest.raises(SystemExit, match="at least two training clips for batch normalisation"):
        train(folder, tmp_path / "signs.onnx", epochs=1, seed=0,
              test_signer="u2", runs=tmp_path / "runs")


def numbered_clip(value: int, label: str, frames: int = 40) -> Clip:
    """Ten frames a second; every frame holds `value` and then its own index."""
    raw = np.full((frames, FRAME_SIZE), value, dtype=np.float32)
    raw[:, 1] = np.arange(frames)
    return Clip(raw, label, "u1", fps=10.0)


def test_a_window_is_a_stretch_from_anywhere_in_the_clip():
    rng = np.random.default_rng(4)
    clip = numbered_clip(1, "A")
    starts = set()
    for _ in range(200):
        frames, label = window(clip, None, rng)
        assert label == "A"
        assert len(frames) == 11  # one second at ten frames a second, both ends included
        start = int(frames[0, 1])
        assert np.array_equal(frames, clip.frames[start : start + len(frames)])
        starts.add(start)
    assert 0 in starts and max(starts) >= 29  # the start of the sign and its end, not only the start
    short = Clip(clip.frames[:2], "A", "u1", fps=10.0)
    assert np.array_equal(window(short, None, rng)[0], short.frames)


def test_a_straddling_window_is_labelled_by_what_fills_it():
    rng = np.random.default_rng(4)
    a, b = numbered_clip(1, "A"), numbered_clip(2, "B")
    seen = set()
    for _ in range(300):
        frames, label = window(a, b, rng)
        own = frames[:, 0] == 1
        assert 0 < own.sum() < len(frames) and np.count_nonzero(np.diff(own)) == 1  # both clips, one join
        share = own.mean()
        assert label == ("A" if share >= 0.6 else "B" if 1 - share >= 0.6 else IDLE_LABEL)
        if own[0]:  # A ends, B begins: the end of A meets the start of B
            assert frames[own][-1, 1] == 39 and frames[~own][0, 1] == 0
        else:
            assert frames[~own][-1, 1] == 39 and frames[own][0, 1] == 0
        seen.add((label, bool(own[0])))
    assert seen == {(label, first) for label in ("A", "B", IDLE_LABEL) for first in (True, False)}
    assert window(a, numbered_clip(2, "A"), rng)[1] == "A"  # the same sign twice is still that sign


def test_every_window_is_one_second_at_the_rate_the_clip_was_tracked_at(tmp_path):
    write_clips(tmp_path, signers=("u1",), per_sign=1)
    clip = load_clips(tmp_path)[0]  # 50 frames at 25 a second
    assert clip.fps == 25 and window_frames(clip) == 26  # one second, both ends included
    assert window_frames(numbered_clip(1, "A")) == 11  # what the translator holds at ten frames a second
    assert window_frames(Clip(clip.frames, "A", "u1")) == 26  # no rate given: taken to last two seconds
    windows = live_windows(clip)
    assert len(windows) == 2 and all(len(w) == 26 for w in windows)
    assert np.array_equal(windows[1], clip.frames[13:39])
    assert np.array_equal(middle_window(clip), clip.frames[12:38])  # what a held-out clip is scored on
    # A one-second take is used as it is.
    take = Clip(clip.frames[:25], "A", "u1", fps=25.0)
    assert len(live_windows(take)) == 1 and len(live_windows(take)[0]) == 25
    assert np.array_equal(middle_window(take), take.frames)
    assert np.array_equal(window(take, None, np.random.default_rng(0))[0], take.frames)


def test_augmenting_on_several_cores_gives_the_same_batch_as_on_one():
    rng = np.random.default_rng(5)
    clips = [Clip(fake_clip(rng, i % 3), "ABC"[i % 3], "u1") for i in range(24)]
    labels = ["A", "B", "C", IDLE_LABEL]
    try:
        x_one, y_one = training_batch(clips, labels, np.random.default_rng(9), workers=1)
        x_many, y_many = training_batch(clips, labels, np.random.default_rng(9), workers=3)
        again, _ = training_batch(clips, labels, np.random.default_rng(10), workers=3)
        shared = data._pool_file  # where spawned workers read the frames from (None when forked)
    finally:
        close_pool()
    assert shared is None or not os.path.exists(shared)  # the frames file goes with the pool
    assert x_one.shape == (24, CLIP_FRAMES, NORMALISED_SIZE)
    assert torch.equal(x_one, x_many) and torch.equal(y_one, y_many)
    assert not torch.equal(x_many, again)  # a new epoch is augmented afresh
    # Some windows straddle two signs and take the other sign's label.
    assert any(labels[i] != clip.label for i, clip in zip(y_one, clips))


def test_threshold_curve_counts_rejects_and_accepts():
    labels = ["A", "B", "_idle"]
    probs = np.array([
        [0.9, 0.05, 0.05],  # A, clearly right
        [0.5, 0.4, 0.1],  # A, right but unsure: rejected above 0.5
        [0.2, 0.7, 0.1],  # A signed, looks like B: would pass as B up to 0.7
        [0.1, 0.1, 0.8],  # idle: never a target, never an accept
    ])
    curve = {row["pass_score"]: row for row in threshold_curve(probs, np.array([0, 0, 0, 2]), labels)}
    assert curve[0.3]["false_reject"] == 1 / 3 and curve[0.3]["false_accept"] == 1 / 4
    assert curve[0.6]["false_reject"] == 2 / 3 and curve[0.6]["false_accept"] == 1 / 4
    assert curve[0.75]["false_accept"] == 0


def test_report_names_signs_that_were_never_tested(tmp_path, capsys):
    """One signer, one clip for B and C: accuracy rests on A alone and must say so."""
    write_clips(tmp_path / "clips", signers=("u1",), counts={"A": 2, "B": 1, "C": 1})
    report = train(tmp_path / "clips", tmp_path / "m" / "signs.onnx", epochs=2, seed=0,
                   test_signer=None, runs=tmp_path / "runs")
    assert report["test_clips"] == 1
    assert report["signs_without_test_clips"] == ["B", "C"]
    assert report["pass_score"] is None  # far too few clips to choose one
    assert "2 of 3 signs had no held-out clip" in capsys.readouterr().out


def test_train_runs_from_a_windows_console(tmp_path):
    """train.py once died at export on Windows: the exporter prints a character
    cp1252 cannot encode. Pytest's own output capture hides that, so run the
    script as a real process with that encoding forced."""
    import os
    import subprocess
    import sys
    from pathlib import Path

    write_clips(tmp_path / "clips", per_sign=4)
    out = tmp_path / "m" / "signs.onnx"
    done = subprocess.run(
        [sys.executable, "train.py", "--clips", str(tmp_path / "clips"), "--out", str(out),
         "--epochs", "1", "--runs", str(tmp_path / "runs")],
        cwd=Path(__file__).resolve().parent, capture_output=True,
        env={**os.environ, "PYTHONIOENCODING": "cp1252"},
    )
    assert done.returncode == 0, done.stderr.decode("cp1252", "replace")[-2000:]
    assert out.is_file()


def test_info_records_where_clips_came_from(tmp_path):
    """A model trained on converted outside footage must say so in the file itself."""
    write_clips(tmp_path / "clips", signers=("u1", "signbank"), per_sign=3)
    out = tmp_path / "signs.onnx"
    report = train(tmp_path / "clips", out, epochs=1, seed=0, test_signer="u1", runs=tmp_path / "runs")
    assert report["info"]["sources"] == {"signbank": 9}
    assert load_recogniser(str(out)).info["sources"] == {"signbank": 9}

    both = tmp_path / "both.onnx"
    report = train(tmp_path / "clips", both, epochs=1, seed=0, test_signer="x", runs=tmp_path / "runs")
    assert report["info"]["sources"] == {"recorded": 9, "signbank": 9}


def test_signnet_can_leave_out_the_temporal_conv():
    torch.manual_seed(4)
    with_conv, without = SignNet(classes=4), SignNet(classes=4, temporal_conv=False)
    count = lambda model: sum(p.numel() for p in model.parameters())  # noqa: E731
    # LayerNorm 640, depthwise 3·320 + 320, pointwise 320·320 + 320.
    assert count(with_conv) - count(without) == 104_640
    assert not any(name.startswith("temporal") for name, _ in without.named_parameters())
    logits = without.eval()(torch.randn(2, CLIP_FRAMES, NORMALISED_SIZE))
    assert logits.shape == (2, 4) and torch.isfinite(logits).all()


def test_a_model_without_the_temporal_conv_exports_and_says_so(tmp_path):
    write_clips(tmp_path / "clips", per_sign=4)
    out = tmp_path / "signs.onnx"
    report = train(tmp_path / "clips", out, epochs=2, seed=0, test_signer="u2", runs=tmp_path / "runs",
                   temporal_conv=False)
    assert report["temporal_conv"] is False
    assert load_recogniser(str(out)).info["temporal_conv"] is False


def test_ablation_pairs_each_seed_and_leaves_no_model_behind(tmp_path):
    from ablate import ablate

    write_clips(tmp_path / "clips", per_sign=4)
    result = ablate(tmp_path / "clips", seeds=[0, 1], epochs=2, test_signer="u2", runs=tmp_path / "runs")
    assert set(result["variants"]) == {"with temporal conv", "without temporal conv"}
    for summary in result["variants"].values():
        assert len(summary["top1"]["runs"]) == 2 and len(summary["top5"]["runs"]) == 2
    paired = [a - b for a, b in zip(result["variants"]["with temporal conv"]["top1"]["runs"],
                                    result["variants"]["without temporal conv"]["top1"]["runs"])]
    assert result["difference"]["top1"]["runs"] == pytest.approx(paired)
    assert list((tmp_path / "runs").glob("ablation-*/ablation.json"))
    assert not list(tmp_path.rglob("*.onnx"))  # the served model is never touched


def test_held_out_outside_signers_are_tested_and_one_signer_words_keep_the_caution(tmp_path):
    """Letters by many outside signers, words by one person: the model must not claim many signers."""
    write_clips(tmp_path / "own", signers=("u1",), per_sign=6)
    write_clips(tmp_path / "letters", signers=("fsboard-1", "fsboard-2"), per_sign=3, counts={"C": 0})
    write_clips(tmp_path / "held", signers=("fsboard-9",), per_sign=2, counts={"C": 0})
    out = tmp_path / "signs.onnx"
    report = train([tmp_path / "own", tmp_path / "letters"], out, epochs=1, seed=0, test_signer=None,
                   runs=tmp_path / "runs", test_dirs=[tmp_path / "held"])
    assert set(report["top1_by_source"]) == {"recorded", "fsboard"}
    assert report["top1_by_source"]["fsboard"]["clips"] == 4
    assert sum(kind["clips"] for kind in report["top1_by_kind"].values()) == report["test_clips"]
    info = load_recogniser(str(out)).info
    assert info["sources"]["fsboard"] == 12
    assert info["signs"]["A"]["signers"] == 3 and info["signs"]["C"]["signers"] == 1
    assert info["signers"] == 1  # C was only ever signed by u1

    with pytest.raises(SystemExit, match="share signers"):
        train([tmp_path / "letters"], out, epochs=1, seed=0, test_signer=None, runs=tmp_path / "runs",
              test_dirs=[tmp_path / "letters"])


def clips_by(**counts):
    """Unread clips: `split` looks only at who signed what."""
    return [Clip(frames=None, label="AB"[n % 2], signer=signer, fps=25) for signer, many in counts.items()
            for n in range(many)]


def test_whoever_has_the_fewest_clips_is_tested_on_only_with_enough_of_them():
    rng = np.random.default_rng(0)
    train_clips, test_clips, note = split(clips_by(u1=100, u2=40, visitor=1), None, rng)
    assert note == "signer u2 held out" and len(test_clips) == 40
    assert {c.signer for c in train_clips} == {"u1", "visitor"}
    # Of one person with many clips and one with a few, neither can be spared.
    train_clips, test_clips, note = split(clips_by(u1=100, visitor=5), None, rng)
    assert "optimistic" in note and 0 < len(test_clips) < 30 and len(train_clips) + len(test_clips) == 105
    # Whoever is asked for is held out, however few they have.
    assert split(clips_by(u1=100, visitor=5), "visitor", rng)[2] == "signer visitor held out"


def test_training_says_which_signs_it_leaves_out(tmp_path, capsys):
    write_clips(tmp_path / "own", signers=("u1",), per_sign=4, counts={"C": 0})
    write_clips(tmp_path / "other", signers=("u2",), per_sign=2)
    report = train([tmp_path / "own", tmp_path / "other"], tmp_path / "signs.onnx", epochs=1, seed=0,
                   test_signer="u2", runs=tmp_path / "runs")
    assert report["signs_left_out"] == ["C"]
    assert "will not know them: C." in capsys.readouterr().out


def test_signer_ids_of_the_app_are_known_as_its_own():
    """Of accounts from before they were random, of those since, and of /train."""
    assert {clip_source(signer) for signer in ("u1", "s0123456789abcdef", "t0123456789abcdef")} == {"recorded"}
    assert clip_source("fsboard-9") == "fsboard" and clip_source("signbank") == "signbank"


def test_words_letters_and_no_sign_are_told_apart():
    assert [clip_kind(label) for label in ("A", "GOOD", "THANK-YOU", IDLE_LABEL)] == ["letters", "words", "words", "no sign"]
