import os
import shutil
import hashlib

# Paths
local_backend = r"F:\Sierra Estates\back end"
local_i_sierra = r"F:\Sierra Estates\i-sierra-2027"
final_repo = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"

def clean_dest_caches(dest_subfolder):
    """Remove any previously copied dot-folders (like .claude, .antigravity) except .github."""
    dest_dir = os.path.join(final_repo, dest_subfolder)
    if not os.path.exists(dest_dir):
        return
    for item in os.listdir(dest_dir):
        item_path = os.path.join(dest_dir, item)
        if item.startswith('.') and item != '.github':
            print(f"Cleaning cache folder: {item_path}")
            try:
                if os.path.isdir(item_path):
                    shutil.rmtree(item_path)
                else:
                    os.remove(item_path)
            except Exception as e:
                print(f"Error cleaning {item}: {e}")

def get_file_hash(filepath):
    """Calculate MD5 hash of a file."""
    hasher = hashlib.md5()
    try:
        with open(filepath, 'rb') as f:
            buf = f.read(65536)
            while len(buf) > 0:
                hasher.update(buf)
                buf = f.read(65536)
        return hasher.hexdigest()
    except Exception:
        return None

def scan_and_sync(source_dir, dest_subfolder):
    """Scan source_dir, compare with dest_subfolder in final_repo, copy unique files."""
    dest_dir = os.path.join(final_repo, dest_subfolder)
    if not os.path.exists(dest_dir):
        os.makedirs(dest_dir)

    copied_count = 0
    skipped_count = 0

    for root, dirs, files in os.walk(source_dir):
        # Skip hidden/cache directories (starting with '.') unless it is '.github'
        parts = os.path.relpath(root, source_dir).split(os.sep)
        should_skip = False
        for part in parts:
            if part.startswith('.') and part != '.github' and part != '.':
                should_skip = True
                break
        
        # Skip package manager/compilation caches
        if any(ignored in parts for ignored in ['node_modules', 'dist', 'build', '.next', '.turbo', '.venv', '__pycache__']):
            should_skip = True

        if should_skip:
            continue

        for file in files:
            # Skip environment configuration files and lockfiles
            if file in ['.env', '.env.local', 'pnpm-lock.yaml', 'package-lock.json']:
                continue
            
            # Skip hidden files
            if file.startswith('.') and file != '.gitignore':
                continue

            src_file = os.path.join(root, file)
            rel_path = os.path.relpath(src_file, source_dir)
            dest_file = os.path.join(dest_dir, rel_path)

            # Check if file exists in final repo
            if os.path.exists(dest_file):
                src_hash = get_file_hash(src_file)
                dest_hash = get_file_hash(dest_file)
                if src_hash == dest_hash:
                    skipped_count += 1
                    continue

            # Copy file
            dest_parent = os.path.dirname(dest_file)
            if not os.path.exists(dest_parent):
                os.makedirs(dest_parent)

            shutil.copy2(src_file, dest_file)
            copied_count += 1
            print(f"Copied: {rel_path} -> {dest_subfolder}")

    print(f"Sync complete for {dest_subfolder}: Copied {copied_count} files, skipped {skipped_count} identical files.")

if __name__ == "__main__":
    print("Starting deep monorepo synchronization and deduplication...")
    
    # Clean up previous dot-cache runs
    clean_dest_caches("back end")
    clean_dest_caches("i-sierra-2027")
    
    # Sync unique backend monorepo components
    scan_and_sync(local_backend, "back end")
    # Sync unique i-sierra-2027 archive components
    scan_and_sync(local_i_sierra, "i-sierra-2027")
    print("Consolidation check complete.")
