import os

TARGET_DIR = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"
SIZE_LIMIT_MB = 1.0  # Files larger than 1MB

def scan(root_dir):
    large_files = []
    for dirpath, dirnames, filenames in os.walk(root_dir):
        # Skip .git directory
        if ".git" in dirnames:
            dirnames.remove(".git")
        for filename in filenames:
            full_path = os.path.join(dirpath, filename)
            try:
                size_bytes = os.path.getsize(full_path)
                size_mb = size_bytes / (1024 * 1024)
                if size_mb >= SIZE_LIMIT_MB:
                    large_files.append((full_path, size_mb))
            except Exception as e:
                pass
    
    # Sort by size descending
    large_files.sort(key=lambda x: x[1], reverse=True)
    
    print(f"--- Files larger than {SIZE_LIMIT_MB}MB ---")
    for path, size in large_files:
        rel_path = os.path.relpath(path, root_dir)
        print(f"{rel_path}: {size:.2f} MB")

if __name__ == "__main__":
    scan(TARGET_DIR)
