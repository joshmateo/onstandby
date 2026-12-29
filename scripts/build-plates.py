#!/usr/bin/env python3
"""
Studio Plate Normalizer for OnStandby (`assets/items/ss-###.webp`)

Replicates the Curated Supply studio asset pipeline:
1. Fetches high-resolution official product packshots for every item in `data/onstandby.json`
   (applying curated official-gallery angle overrides where the default hero shot has
   packaging overlays, edge clipping, or multi-angle collages).
2. Preserves native manufacturer alpha masks when already isolated (`alpha = 0` backdrop),
   or strips opaque studio backdrops via `rembg` (`isnet-general-use`) + interior-hole
   background keying & edge color decontamination.
3. Computes the tight physical-hardware bounding box (`alpha >= 48`) so soft shadows never
   skew centering, scales each silhouette with optical-mass + max-span balancing onto a
   uniform 960x768 (5:4) RGBA canvas, and exports lightweight transparent `.webp` plates.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from rembg import new_session, remove
from scipy import ndimage

REPO_ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = REPO_ROOT / "data" / "onstandby.json"
PLATES_DIR = REPO_ROOT / "assets" / "items"
MANIFEST_PATH = PLATES_DIR / "manifest.json"

CANVAS_W = 960
CANVAS_H = 768

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Official product-page gallery frame selections for cleaner single-object isolation
CURATED_SOURCE_OVERRIDES: dict[str, dict] = {
    "ss-003": {
        # Full uncropped circular cable coil from Mechcables' official gallery (vs edge-clipped DSC_0457)
        "source_image_url": "https://mechcables.com/cdn/shop/products/DSC_0456.jpg?v=1668727625&width=1400",
        "clear_interior_holes": True,
        "hole_tol": 34.0,
    },
    "ss-008": {
        "clear_interior_holes": True,
        "hole_tol": 26.0,
    },
    "ss-009": {
        "clear_interior_holes": True,
        "hole_tol": 22.0,
    },
    "ss-010": {
        # Clean white-backdrop studio pair from SVS's official gallery (vs macro plug close-up)
        "source_image_url": "https://www.svsound.com/cdn/shop/products/soundpath_rca_connector_pair.jpg?v=1587659123&width=1400",
        "bottom_bleed": True,
    },
    "ss-014": {
        # 3/4 architectural chassis perspective from Audiolab's official gallery
        "source_image_url": "https://www.audiolab.co.uk/cdn/shop/files/6000CDTBlack2048x2048jpg_2.jpg?v=1691045935&width=1400",
    },
    "ss-017": {
        # Isolate the top-down US layout keyboard from the stacked top+side modal composite
        "pre_crop": (0.0, 0.0, 1.0, 0.78),
    },
}


def upgrade_fetch_resolution(url: str) -> str:
    if "/cdn/shop/" in url and "width=1000" in url:
        return url.replace("width=1000", "width=1400")
    return url


def fetch_image(url: str) -> Image.Image:
    fetch_url = upgrade_fetch_resolution(url)
    req = urllib.request.Request(
        fetch_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "image/png,image/webp,image/jpeg,image/*;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read()
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def has_native_transparency(arr: np.ndarray) -> bool:
    alpha = arr[:, :, 3]
    h, w = alpha.shape
    corners = [
        alpha[0:6, 0:6].mean(),
        alpha[0:6, max(0, w - 6) : w].mean(),
        alpha[max(0, h - 6) : h, 0:6].mean(),
        alpha[max(0, h - 6) : h, max(0, w - 6) : w].mean(),
    ]
    transparent_ratio = float(np.mean(alpha < 16))
    return max(corners) < 12.0 and transparent_ratio > 0.10


def estimate_border_bg_color(arr: np.ndarray) -> np.ndarray:
    rgb = arr[:, :, :3].astype(np.float32)
    top = rgb[0:6, :, :].reshape(-1, 3)
    bottom = rgb[-6:, :, :].reshape(-1, 3)
    left = rgb[:, 0:6, :].reshape(-1, 3)
    right = rgb[:, -6:, :].reshape(-1, 3)
    border = np.concatenate([top, bottom, left, right], axis=0)
    return np.median(border, axis=0)


def decontaminate_edges(rgba: np.ndarray, bg_color: np.ndarray) -> np.ndarray:
    out = rgba.copy().astype(np.float32)
    alpha = out[:, :, 3:4] / 255.0
    edge = (out[:, :, 3] > 4) & (out[:, :, 3] < 242)
    if not np.any(edge):
        return rgba

    a_safe = np.maximum(alpha, 0.18)
    rgb = out[:, :, :3]
    unmixed = (rgb - (1.0 - alpha) * bg_color.reshape(1, 1, 3)) / a_safe
    unmixed = np.clip(unmixed, 0.0, 255.0)

    blend = np.clip(1.0 - alpha, 0.0, 0.85)
    corrected = rgb * (1.0 - blend) + unmixed * blend
    out[:, :, :3] = np.where(edge[:, :, None], corrected, rgb)
    return np.clip(out, 0, 255).astype(np.uint8)


def strip_background(im: Image.Image, session, cfg: dict) -> Image.Image:
    if "pre_crop" in cfg:
        l, t, r, b = cfg["pre_crop"]
        w, h = im.size
        im = im.crop((int(w * l), int(h * t), int(w * r), int(h * b)))

    arr = np.array(im)
    if has_native_transparency(arr):
        # Clean stray sub-pixel corner noise while keeping soft studio shadows
        cleaned = arr.copy()
        cleaned[cleaned[:, :, 3] <= 3] = 0
        return Image.fromarray(cleaned, mode="RGBA")

    bg_color = estimate_border_bg_color(arr)
    cutout = remove(im, session=session, post_process_mask=True).convert("RGBA")
    cut_arr = np.array(cutout)

    # Clear trapped background inside enclosed cable loops or slatted gaps when configured
    if cfg.get("clear_interior_holes"):
        tol = float(cfg.get("hole_tol", 28.0))
        rgb = arr[:, :, :3].astype(np.float32)
        dist = np.linalg.norm(rgb - bg_color.reshape(1, 1, 3), axis=2)
        # Pixels very close to the backdrop color with low local gradient are background
        gx = ndimage.sobel(rgb.mean(axis=2), axis=1)
        gy = ndimage.sobel(rgb.mean(axis=2), axis=0)
        grad = np.hypot(gx, gy)
        bg_like = (dist < tol) & (grad < 28.0)
        # Smooth mask transition so inner coil edges stay antialiased
        hole_alpha = np.where(bg_like, 0.0, 1.0).astype(np.float32)
        hole_alpha = ndimage.gaussian_filter(hole_alpha, sigma=0.8)
        combined_a = cut_arr[:, :, 3].astype(np.float32) * np.clip(hole_alpha * 1.15, 0.0, 1.0)
        cut_arr[:, :, 3] = np.clip(combined_a, 0, 255).astype(np.uint8)

    # Remove tiny disconnected floating dust islands (< 0.08% of largest component)
    fg_mask = cut_arr[:, :, 3] > 20
    labeled, num_features = ndimage.label(fg_mask)
    if num_features > 1:
        sizes = ndimage.sum(fg_mask, labeled, range(1, num_features + 1))
        max_size = float(np.max(sizes)) if len(sizes) else 0.0
        keep = np.zeros(num_features + 1, dtype=bool)
        for idx_comp, sz in enumerate(sizes, start=1):
            if sz >= max_size * 0.004:
                keep[idx_comp] = True
        valid = keep[labeled]
        valid_dilated = ndimage.binary_dilation(valid, iterations=3)
        cut_arr[:, :, 3] = np.where(valid_dilated, cut_arr[:, :, 3], 0)

    cut_arr = decontaminate_edges(cut_arr, bg_color)
    cut_arr[cut_arr[:, :, 3] <= 4] = 0
    return Image.fromarray(cut_arr, mode="RGBA")


def normalize_plate(cutout: Image.Image, cfg: dict | None = None) -> Image.Image:
    cfg = cfg or {}
    arr = np.array(cutout)
    alpha = arr[:, :, 3]

    # Core hardware mask ignores faint contact-shadow haze so centering & scale are exact
    core_mask = alpha >= 52
    if not np.any(core_mask):
        core_mask = alpha >= 12
    if not np.any(core_mask):
        return Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))

    ys, xs = np.where(core_mask)
    core_x0, core_x1 = int(xs.min()), int(xs.max()) + 1
    core_y0, core_y1 = int(ys.min()), int(ys.max()) + 1
    core_w = max(1, core_x1 - core_x0)
    core_h = max(1, core_y1 - core_y0)

    bottom_bleed = bool(cfg.get("bottom_bleed", False))

    # Full visible mask preserves subtle studio shadows around the core silhouette
    vis_ys, vis_xs = np.where(alpha >= 8)
    vis_x0 = max(0, min(int(vis_xs.min()), core_x0) - 2)
    vis_y0 = max(0, min(int(vis_ys.min()), core_y0) - 2)
    vis_x1 = min(arr.shape[1], max(int(vis_xs.max()) + 1, core_x1) + 2)
    vis_y1 = arr.shape[0] if bottom_bleed else min(arr.shape[0], max(int(vis_ys.max()) + 1, core_y1) + 2)

    trimmed = cutout.crop((vis_x0, vis_y0, vis_x1, vis_y1))
    # Core hardware center inside `trimmed`
    core_cx = ((core_x0 + core_x1) / 2.0) - vis_x0
    core_cy = ((core_y0 + core_y1) / 2.0) - vis_y0

    # Optical mass balancing:
    # - Slender / hollow objects (low fill density or extreme aspect) can span up to 78% W / 78% H
    # - Dense solid blocks (subwoofers, displays, macro pads) are gently reined in by visual mass
    opaque_mass = float(np.sum(alpha[core_y0:core_y1, core_x0:core_x1].astype(np.float32) / 255.0))
    canvas_area = float(CANVAS_W * CANVAS_H)

    max_w = CANVAS_W * 0.78
    max_h = CANVAS_H * (0.86 if bottom_bleed else 0.78)
    target_mass = canvas_area * 0.27

    scale_w = max_w / core_w
    scale_h = max_h / core_h
    scale_mass = math.sqrt(target_mass / max(1.0, opaque_mass))

    scale = min(scale_w, scale_h, scale_mass)

    # Also guarantee soft shadows inside `trimmed` never clip against canvas edges
    max_vis_h_ratio = 0.92 if bottom_bleed else 0.90
    max_vis_scale = min((CANVAS_W * 0.90) / trimmed.width, (CANVAS_H * max_vis_h_ratio) / trimmed.height)
    scale = min(scale, max_vis_scale)

    new_w = max(1, int(round(trimmed.width * scale)))
    new_h = max(1, int(round(trimmed.height * scale)))
    resized = trimmed.resize((new_w, new_h), Image.Resampling.LANCZOS)

    paste_x = int(round((CANVAS_W / 2.0) - (core_cx * scale)))
    pad_min = 24
    paste_x = max(pad_min, min(CANVAS_W - new_w - pad_min, paste_x))

    if bottom_bleed:
        paste_y = CANVAS_H - new_h
    else:
        paste_y = int(round((CANVAS_H / 2.0) - (core_cy * scale)))
        paste_y = max(pad_min, min(CANVAS_H - new_h - pad_min, paste_y))

    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(resized, (paste_x, paste_y), resized)
    return canvas


def render_proof_sheet(plates: list[tuple[str, str, Path]], out_path: Path) -> None:
    cols = 4
    rows = (len(plates) + cols - 1) // cols
    tile_w, tile_h = 340, 290
    sheet = Image.new("RGB", (cols * tile_w, rows * tile_h), (246, 245, 240))
    draw = ImageDraw.Draw(sheet)

    # Plinth fill matching warm Curated Supply neutral (`#EEECE5`)
    plinth_rgb = (238, 236, 229, 255)

    for idx, (item_id, brand, webp_path) in enumerate(plates):
        gx = (idx % cols) * tile_w
        gy = (idx // cols) * tile_h
        pad = 14
        pw, ph = tile_w - pad * 2, tile_h - 42

        plate_im = Image.open(webp_path).convert("RGBA")
        plinth = Image.new("RGBA", (pw, ph), plinth_rgb)
        scaled = plate_im.resize((pw, ph), Image.Resampling.LANCZOS)
        comp = Image.alpha_composite(plinth, scaled).convert("RGB")

        sheet.paste(comp, (gx + pad, gy + 30))
        draw.rectangle([gx + pad, gy + 30, gx + pad + pw - 1, gy + 30 + ph - 1], outline=(203, 200, 190))
        draw.text((gx + pad, gy + 10), f"{item_id} · {brand}", fill=(17, 17, 16))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build isolated RGBA WebP studio plates for OnStandby.")
    parser.add_argument("--only", nargs="*", help="Process only specific item IDs (e.g. ss-003 ss-017)")
    parser.add_argument("--proof", type=Path, help="Optional path to save a composite visual proof PNG")
    parser.add_argument("--update-json", action="store_true", help="Point data/onstandby.json image_url to ./assets/items/<id>.webp")
    args = parser.parse_args()

    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    PLATES_DIR.mkdir(parents=True, exist_ok=True)

    manifest: dict[str, dict] = {}
    if MANIFEST_PATH.exists():
        try:
            manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    only_ids = set(args.only) if args.only else None
    session = new_session("isnet-general-use")
    rendered_plates: list[tuple[str, str, Path]] = []

    for item in catalog["items"]:
        item_id = item["id"]
        out_webp = PLATES_DIR / f"{item_id}.webp"

        if only_ids and item_id not in only_ids:
            if out_webp.exists():
                rendered_plates.append((item_id, item["brand"], out_webp))
            continue

        cfg = CURATED_SOURCE_OVERRIDES.get(item_id, {})
        prev_meta = manifest.get(item_id, {})

        # Resolve upstream source image URL (override -> manifest upstream -> item.image_url if https)
        upstream_img = cfg.get("source_image_url")
        if not upstream_img:
            if isinstance(item.get("image_url"), str) and item["image_url"].startswith("https://"):
                upstream_img = item["image_url"]
            elif prev_meta.get("upstream_image_url"):
                upstream_img = prev_meta["upstream_image_url"]

        if not upstream_img:
            print(f"[build-plates] Skipping {item_id}: no upstream image URL", file=sys.stderr)
            continue

        print(f"[build-plates] Processing {item_id} ({item['brand']}) <- {upstream_img}")
        raw_im = fetch_image(upstream_img)
        cutout = strip_background(raw_im, session=session, cfg=cfg)
        plate = normalize_plate(cutout, cfg=cfg)
        plate.save(out_webp, format="WEBP", quality=90, alpha_quality=95, method=6)

        size_kb = out_webp.stat().st_size / 1024.0
        print(f"  -> Saved {out_webp.relative_to(REPO_ROOT)} ({CANVAS_W}x{CANVAS_H} RGBA, {size_kb:.1f} KB)")

        manifest[item_id] = {
            "product_url": item["url"],
            "upstream_image_url": upstream_img,
            "plate": f"./assets/items/{item_id}.webp",
            "width": CANVAS_W,
            "height": CANVAS_H,
        }
        rendered_plates.append((item_id, item["brand"], out_webp))

    # Deterministic key order in manifest
    ordered_manifest = {k: manifest[k] for k in sorted(manifest.keys())}
    MANIFEST_PATH.write_text(json.dumps(ordered_manifest, indent=2) + "\n", encoding="utf-8")

    if args.update_json:
        changed = False
        for item in catalog["items"]:
            local_rel = f"./assets/items/{item['id']}.webp"
            if (PLATES_DIR / f"{item['id']}.webp").exists() and item.get("image_url") != local_rel:
                item["image_url"] = local_rel
                changed = True
        if changed:
            CATALOG_PATH.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
            print(f"[build-plates] Updated image_url references in {CATALOG_PATH.relative_to(REPO_ROOT)}")

    if args.proof and rendered_plates:
        render_proof_sheet(rendered_plates, args.proof)
        print(f"[build-plates] Saved visual proof sheet -> {args.proof}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
