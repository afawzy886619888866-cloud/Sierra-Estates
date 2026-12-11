import os
import shutil

TARGET_DIR = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final\archive"
FOLDERS_TO_DELETE = {
    "AppData",
    "uv",
    ".uv",
    "cache",
    ".cache",
    "coverage",
    ".clj-kondo",
    "release_bins",
    "__pycache__",
    ".gradle",
    "node_modules",
    ".next",
    "build",
    "dist"
}

def cleanup(root_dir):
    deleted_count = 0
    deleted_bytes = 0
    for dirpath, dirnames, filenames in os.walk(root_dir, topdown=False):
        for dirname in list(dirnames):
            if dirname in FOLDERS_TO_DELETE or dirname.startswith(".pytest") or dirname.startswith(".sass-cache"):
                full_path = os.path.join(dirpath, dirname)
                print(f"Deleting: {full_path}")
                try:
                    # Calculate size before deletion
                    size = 0
                    for r, d, f in os.walk(full_path):
                        for file in f:
                            fp = os.path.join(r, file)
                            if os.path.exists(fp):
                                size += os.path.getsize(fp)
                    
                    shutil.rmtree(full_path, ignore_errors=True)
                    deleted_count += 1
                    deleted_bytes += size
                except Exception as e:
                    print(f"Error deleting {full_path}: {e}")
                    
    # Also delete any .bin or .pyd or .tsbuildinfo files directly in archive/
    for dirpath, dirnames, filenames in os.walk(root_dir):
        for filename in filenames:
            if filename.endswith(".pyd") or filename.endswith(".tsbuildinfo") or filename.endswith(".pyc") or filename.endswith(".pyo"):
                full_path = os.path.join(dirpath, filename)
                try:
                    size = os.path.getsize(full_path)
                    os.remove(full_path)
                    deleted_count += 1
                    deleted_bytes += size
                    print(f"Deleted file: {full_path}")
                except Exception:
                    pass

    print(f"Archive cleanup complete. Deleted {deleted_count} items, approx {deleted_bytes / (1024*1024):.2f} MB.")

if __name__ == "__main__":
    cleanup(TARGET_DIR)
