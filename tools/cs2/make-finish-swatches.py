"""Build finish swatch thumbnails from extracted CS2 paint-kit PNGs.

The extractor (`extract-finish-textures.py`) writes one folder per kit under
`build/finishes/textures/`, named `<kitId>-<kitName>`, with the decoded color
and normal PNGs beneath Source 2 Viewer's VPK folder layout. This tool turns
each color map into the two images the armory picker uses:

  assets/finishes/<kitId>/swatch.png    96 x 96
  assets/finishes/<kitId>/preview.png  256 x 256

A paint texture is a UV atlas, not a product photo: several kits (the laminate
family, gold arabesque) place a small design on a flat black or tan field. For
those, the borders are sampled to estimate the background color, an Otsu split
on the color distance finds the painted content, and the content bounding box
is cropped with a 4% margin and padded back to a square with the sampled
background. Textures whose content already fills at least 85% of the image are
kept full-bleed instead of being trimmed by noise. Alpha is not used as a mask:
CS2 paint alpha carries wear/grunge data, not transparency, so the swatch is
opaque RGB.

usage:
  py -3 tools/cs2/make-finish-swatches.py
  py -3 tools/cs2/make-finish-swatches.py --dry-run
  py -3 tools/cs2/make-finish-swatches.py --force
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TEXTURES = ROOT / "build" / "finishes" / "textures"
DEFAULT_KITS = ROOT / "build" / "finishes" / "kits.json"
DEFAULT_OUT = game_files("assets/finishes")
DEFAULT_REPORT = ROOT / "build" / "finishes" / "swatches-report.json"

SWATCH_SIZE = 96
PREVIEW_SIZE = 256
BACKGROUND_BORDER = 8
MIN_THRESHOLD = 24
CONTENT_MARGIN = 0.04
FULL_BLEED_AREA = 0.85
SIGNIFICANT_PIXELS = 0.01
NON_COLOR_WORDS = ("normal", "rough", "mask", "_ao")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--textures", type=Path, default=DEFAULT_TEXTURES, help="extracted texture root")
    parser.add_argument("--kits", type=Path, default=DEFAULT_KITS, help="compact kits.json, used to validate ids")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="swatch output root")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="JSON run report")
    parser.add_argument("--force", action="store_true", help="rewrite swatches that already exist")
    parser.add_argument("--dry-run", action="store_true", help="report the plan without writing images")
    return parser.parse_args(argv)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_kit_index(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        print(f"warning: could not read {path}: {error}", file=sys.stderr)
        return {}
    return data if isinstance(data, dict) else {}


def color_from_manifest(textures: Path) -> dict[str, Path]:
    """Map kit id -> decoded color PNG using the extractor manifest when present."""
    manifest_path = textures / "manifest.json"
    if not manifest_path.exists():
        return {}
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    found: dict[str, Path] = {}
    for result in manifest.get("results", []):
        kit_id = str(result.get("kitIndex", "")).strip()
        color = (result.get("textures") or {}).get("color") or []
        if not kit_id or not color:
            continue
        candidate = Path(color[0].get("png", ""))
        if candidate.is_file():
            found[kit_id] = candidate
    return found


def kit_folders(textures: Path) -> list[tuple[str, Path]]:
    folders: list[tuple[str, Path]] = []
    for entry in textures.iterdir():
        if not entry.is_dir():
            continue
        prefix = entry.name.split("-", 1)[0]
        if not prefix.isdigit():
            continue
        folders.append((prefix, entry))
    return sorted(folders, key=lambda item: int(item[0]))


def find_color_png(kit_id: str, folder: Path, manifest_colors: dict[str, Path]) -> Path | None:
    manifest_png = manifest_colors.get(kit_id)
    if manifest_png and manifest_png.is_file():
        return manifest_png
    candidates = []
    for path in folder.rglob("*.png"):
        stem = path.stem.lower()
        if any(word in stem for word in NON_COLOR_WORDS):
            continue
        candidates.append(path)
    if not candidates:
        return None
    # A kit normally has exactly one color map. If a retry left more than one,
    # take the largest image so the swatch uses the most complete export.
    return max(candidates, key=lambda path: path.stat().st_size)


def otsu_threshold(values: np.ndarray) -> int:
    hist, _ = np.histogram(values, bins=256, range=(0, 255))
    hist = hist.astype(np.float64)
    total = hist.sum()
    if total <= 0:
        return 0
    sum_all = np.dot(np.arange(256), hist)
    weight_back = 0.0
    sum_back = 0.0
    best_variance = 0.0
    best_threshold = 0
    for threshold in range(256):
        weight_back += hist[threshold]
        if weight_back == 0:
            continue
        weight_front = total - weight_back
        if weight_front == 0:
            break
        sum_back += threshold * hist[threshold]
        mean_back = sum_back / weight_back
        mean_front = (sum_all - sum_back) / weight_front
        variance = weight_back * weight_front * (mean_back - mean_front) ** 2
        if variance > best_variance:
            best_variance = variance
            best_threshold = threshold
    return best_threshold


def content_region(image: Image.Image) -> tuple[tuple[int, int, int, int], tuple[int, int, int], int]:
    """Return (bbox, background RGB, threshold) for the dominant content."""
    rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    height, width, _ = rgb.shape
    border = max(1, min(BACKGROUND_BORDER, height // 8, width // 8))
    band = np.concatenate(
        [
            rgb[:border].reshape(-1, 3),
            rgb[-border:].reshape(-1, 3),
            rgb[:, :border].reshape(-1, 3),
            rgb[:, -border:].reshape(-1, 3),
        ]
    )
    background = tuple(int(round(value)) for value in np.median(band, axis=0))
    distance = np.abs(rgb - np.asarray(background, dtype=np.int16)).max(axis=2).astype(np.uint8)
    threshold = max(otsu_threshold(distance.ravel()), MIN_THRESHOLD)
    mask = distance > threshold

    min_columns = max(3, int(round(width * SIGNIFICANT_PIXELS)))
    min_rows = max(3, int(round(height * SIGNIFICANT_PIXELS)))
    columns = np.flatnonzero(mask.sum(axis=0) >= min_columns)
    rows = np.flatnonzero(mask.sum(axis=1) >= min_rows)
    if not len(columns) or not len(rows):
        return (0, 0, width, height), background, threshold
    bbox = (int(columns[0]), int(rows[0]), int(columns[-1]) + 1, int(rows[-1]) + 1)
    return bbox, background, threshold


def build_square(image: Image.Image) -> tuple[Image.Image, dict]:
    bbox, background, threshold = content_region(image)
    width, height = image.size
    box_width = bbox[2] - bbox[0]
    box_height = bbox[3] - bbox[1]
    area_ratio = (box_width * box_height) / (width * height)
    info = {
        "background": "#%02x%02x%02x" % background,
        "bbox": list(bbox),
        "threshold": threshold,
        "contentAreaRatio": round(area_ratio, 4),
    }
    if area_ratio >= FULL_BLEED_AREA:
        info.update(mode="full", sourceBox=[0, 0, width, height], square=width)
        return image, info

    margin = int(round(max(box_width, box_height) * CONTENT_MARGIN))
    side = max(box_width, box_height) + margin * 2
    content = image.crop(bbox)
    canvas = Image.new("RGB", (side, side), background)
    canvas.paste(content, ((side - box_width) // 2, (side - box_height) // 2))
    info.update(mode="content", sourceBox=list(bbox), square=side, margin=margin)
    return canvas, info


def png_size(path: Path) -> tuple[int, int] | None:
    try:
        with Image.open(path) as image:
            return image.size
    except (OSError, ValueError):
        return None


def write_png(image: Image.Image, path: Path, size: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rendered = image if image.size == (size, size) else image.resize((size, size), Image.Resampling.LANCZOS)
    temporary = path.with_suffix(".png.tmp")
    rendered.save(temporary, format="PNG", optimize=True)
    os.replace(temporary, path)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    textures = args.textures.resolve()
    out_root = args.out.resolve()
    report_path = args.report.resolve()
    if not textures.is_dir():
        print(f"error: texture root not found: {textures}", file=sys.stderr)
        return 2

    kits = load_kit_index(args.kits)
    manifest_colors = color_from_manifest(textures)
    folders = kit_folders(textures)
    if not folders:
        print(f"error: no <kitId>-<name> folders under {textures}", file=sys.stderr)
        return 2

    records = []
    missing = []
    written = 0
    skipped = 0
    for kit_id, folder in folders:
        record = {
            "kitId": kit_id,
            "folder": folder.name,
            "name": kits.get(kit_id, {}).get("name"),
        }
        color_png = find_color_png(kit_id, folder, manifest_colors)
        if color_png is None:
            record["status"] = "missing-color"
            missing.append(kit_id)
            records.append(record)
            print(f"[missing color] {kit_id} {folder.name}")
            continue
        record["color"] = str(color_png.relative_to(textures)) if color_png.is_relative_to(textures) else str(color_png)
        record["colorSha256"] = sha256_file(color_png)
        swatch_path = out_root / kit_id / "swatch.png"
        preview_path = out_root / kit_id / "preview.png"
        record["swatch"] = str(swatch_path.relative_to(ROOT)) if swatch_path.is_relative_to(ROOT) else str(swatch_path)
        record["preview"] = str(preview_path.relative_to(ROOT)) if preview_path.is_relative_to(ROOT) else str(preview_path)
        up_to_date = (
            png_size(swatch_path) == (SWATCH_SIZE, SWATCH_SIZE)
            and png_size(preview_path) == (PREVIEW_SIZE, PREVIEW_SIZE)
            and swatch_path.stat().st_mtime >= color_png.stat().st_mtime
            and preview_path.stat().st_mtime >= color_png.stat().st_mtime
        )
        if up_to_date and not args.force:
            record["status"] = "up-to-date"
            record["swatchBytes"] = swatch_path.stat().st_size
            record["previewBytes"] = preview_path.stat().st_size
            record["swatchSha256"] = sha256_file(swatch_path)
            record["previewSha256"] = sha256_file(preview_path)
            skipped += 1
            records.append(record)
            continue
        try:
            with Image.open(color_png) as opened:
                square, info = build_square(opened.convert("RGB"))
        except (OSError, ValueError) as error:
            record["status"] = "error"
            record["error"] = str(error)
            records.append(record)
            print(f"[error] {kit_id} {folder.name}: {error}")
            continue
        record.update(info)
        record["status"] = "planned" if args.dry_run else "written"
        if not args.dry_run:
            write_png(square, swatch_path, SWATCH_SIZE)
            write_png(square, preview_path, PREVIEW_SIZE)
            record["swatchBytes"] = swatch_path.stat().st_size
            record["previewBytes"] = preview_path.stat().st_size
            record["swatchSha256"] = sha256_file(swatch_path)
            record["previewSha256"] = sha256_file(preview_path)
            written += 1
        records.append(record)
        print(f"[{record['status']}] {kit_id} {folder.name} {info['mode']} area={info['contentAreaRatio']:.0%}")

    if not args.dry_run:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        total_bytes = sum(
            record.get("swatchBytes", 0) + record.get("previewBytes", 0) for record in records
        )
        report = {
            "schemaVersion": 1,
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "textures": str(textures.relative_to(ROOT)) if textures.is_relative_to(ROOT) else str(textures),
            "out": str(out_root.relative_to(ROOT)) if out_root.is_relative_to(ROOT) else str(out_root),
            "sizes": {"swatch": SWATCH_SIZE, "preview": PREVIEW_SIZE},
            "counts": {
                "kits": len(folders),
                "written": written,
                "upToDate": skipped,
                "missingColor": len(missing),
                "errors": sum(1 for record in records if record.get("status") == "error"),
            },
            "totalBytes": total_bytes,
            "missingColor": missing,
            "kits": records,
        }
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(
            f"{len(folders)} kits, {written} written, {skipped} up-to-date, "
            f"{len(missing)} missing color, {total_bytes} bytes"
        )
        print(f"report: {report_path}")
    else:
        print(f"dry run: {len(folders)} kits, {len(missing)} missing color")
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
