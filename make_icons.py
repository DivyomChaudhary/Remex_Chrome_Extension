"""
Helper script to resize the Remex icon into the 3 sizes Chrome requires.
Run this ONCE from the 'Remex manifest' folder:
    python make_icons.py
Requires Pillow: pip install Pillow
"""
import os, sys

try:
    from PIL import Image
except ImportError:
    print("Pillow not found. Installing...")
    os.system(f"{sys.executable} -m pip install Pillow --quiet")
    # pyrefly: ignore [missing-import]
    from PIL import Image

# Path to the source icon (the generated PNG)
SRC = r"C:\Users\divyo\.gemini\antigravity-ide\brain\9c51b648-f3d8-4275-b84e-4b1d10b26c59\remex_icon_1786487920935.png"

# Output directory
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icons")
os.makedirs(OUT_DIR, exist_ok=True)

SIZES = [16, 48, 128]

img = Image.open(SRC).convert("RGBA")

for size in SIZES:
    resized = img.resize((size, size), Image.LANCZOS)
    out_path = os.path.join(OUT_DIR, f"icon{size}.png")
    resized.save(out_path, "PNG")
    print(f"  OK  Saved icon{size}.png")

print("\nAll icons created in the 'icons/' folder.")
