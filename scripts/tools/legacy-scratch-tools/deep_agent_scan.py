import os
import hashlib
import json

# Target consolidated repository
final_repo = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"

# Source folders to scan
source_folders = {
    "local_agents": r"F:\Sierra Estates\.agents",
    "local_agent_memory": r"F:\Sierra Estates\.agent_memory",
    "local_backend": r"F:\Sierra Estates\back end",
    "local_i_sierra": r"F:\Sierra Estates\i-sierra-2027",
    "local_backup": r"F:\Sierra Estates\backup_sierra_blu_full_v2",
    "cloned_i-sierra-2027": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\i-sierra-2027",
    "cloned_sierra-2026": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\sierra-2026",
    "cloned_Sierra-Blu-Systm": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Blu-Systm",
    "cloned_frontend": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\frontend",
    "cloned_sierra-estates": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\sierra-estates",
    "cloned_New-folder": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\New-folder",
    "cloned_28-5-Si": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\28-5-Si",
    "cloned_3030": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\3030",
    "cloned_68e6464b99f91883e5fc1c2c2d41e34852b59d5460a7233cb507631612785c27": r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\68e6464b99f91883e5fc1c2c2d41e34852b59d5460a7233cb507631612785c27"
}

def get_file_hash(filepath):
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

# Build a map of all file hashes in the consolidated repo
print("Indexing consolidated repository...")
final_hashes = {}
final_filenames = {}
for root, dirs, files in os.walk(final_repo):
    # Skip common junk directories
    dirs[:] = [d for d in dirs if not (d.startswith('.') and d not in ['.github', '.agents', '.agent_memory']) and d not in ['node_modules', 'dist', 'build', '.next', '.turbo', '.venv', '__pycache__', '.git', '.pnpm', '.pnpm-store', '.rustup', '.windsurf']]
    for file in files:
        filepath = os.path.join(root, file)
        h = get_file_hash(filepath)
        if h:
            final_hashes[h] = filepath
            final_filenames[file] = filepath

print(f"Indexed {len(final_hashes)} unique file hashes from consolidated repo.")

# Scan source folders for agent, workflow, and bot files
print("\nScanning source folders for unique agent, bot, and workflow files...")
unique_files = []

for label, src_dir in source_folders.items():
    if not os.path.exists(src_dir):
        print(f"Directory does not exist: {src_dir} ({label})")
        continue
        
    print(f"Scanning {label}: {src_dir}...")
    for root, dirs, files in os.walk(src_dir):
        # Skip package manager/compilation folders
        dirs[:] = [d for d in dirs if not (d.startswith('.') and d not in ['.github', '.agents', '.agent_memory']) and d not in ['node_modules', 'dist', 'build', '.next', '.turbo', '.venv', '__pycache__', '.git', '.pnpm', '.pnpm-store', '.rustup', '.windsurf']]
        
        # Check if directory name suggests agents, workflows, bots, or skills
        rel_dir = os.path.relpath(root, src_dir)
        is_agent_related = any(k in root.lower() for k in ['agent', 'workflow', 'bot', 'finder', 'scraper', 'skill'])
        
        if not is_agent_related:
            continue
            
        for file in files:
            # Skip common lockfiles and dotfiles
            if file in ['package-lock.json', 'pnpm-lock.yaml', '.env', '.env.local'] or file.startswith('.'):
                continue
                
            filepath = os.path.join(root, file)
            h = get_file_hash(filepath)
            if not h:
                continue
                
            # If hash already exists in consolidated repo, it's a duplicate
            if h in final_hashes:
                continue
                
            # If the filename and size/content are different, it's unique!
            rel_file_path = os.path.relpath(filepath, src_dir)
            unique_files.append({
                "source_label": label,
                "absolute_path": filepath,
                "relative_path": rel_file_path,
                "filename": file,
                "hash": h,
                "size": os.path.getsize(filepath)
            })

print(f"\nScan complete. Found {len(unique_files)} unique agent/bot/workflow files that are not in the consolidated repository.")

# Save results to a JSON file
with open("unique_agent_files.json", "w") as f:
    json.dump(unique_files, f, indent=2)

print("Results written to unique_agent_files.json")
