import os
import shutil

TARGET_DIR = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"
FOLDERS_TO_DELETE = {
    "node_modules",
    ".next",
    ".venv",
    "venv",
    ".gradle",
    "build",
    "dist",
    "out",
    "__pycache__",
    ".pytest_cache",
    ".cache",
    "Pods"
}

def cleanup(root_dir):
    deleted_count = 0
    deleted_bytes = 0
    for dirpath, dirnames, filenames in os.walk(root_dir, topdown=False):
        # We process bottom-up to safely delete nested directories
        for dirname in list(dirnames):
            if dirname in FOLDERS_TO_DELETE:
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
    print(f"Cleanup complete. Deleted {deleted_count} directories, approx {deleted_bytes / (1024*1024):.2f} MB.")

if __name__ == "__main__":
    cleanup(TARGET_DIR)
