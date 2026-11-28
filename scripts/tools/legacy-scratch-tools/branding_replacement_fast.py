import os

final_repo = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"

active_dirs = [
    os.path.join(final_repo, "frontend"),
    os.path.join(final_repo, "backend"),
    os.path.join(final_repo, "agents"),
    os.path.join(final_repo, "workflows"),
]

replacements = [
    ("Sierra Blu Realty", "Sierra Estates"),
    ("sierra-blu-realty", "sierra-estates"),
    ("Sierra-Blu-Realty", "Sierra-Estates"),
    ("Sierra Blu", "Sierra Estates"),
    ("sierra-blu", "sierra-estates"),
    ("Sierra-Blu", "Sierra Estates"),
    ("SierraBlue", "SierraEstates"),
    ("sierrablu", "sierraestates"),
]

def replace_branding_in_file(filepath):
    try:
        # Read as binary to handle encoding and avoid decode failures
        with open(filepath, 'rb') as f:
            content = f.read()
            
        modified = False
        
        # Try decoding as utf-8 or latin-1
        decoded = None
        for encoding in ['utf-8', 'latin-1']:
            try:
                decoded = content.decode(encoding)
                current_encoding = encoding
                break
            except Exception:
                continue
                
        if decoded is None:
            return False
            
        # Perform replacements on decoded text
        for search, replace in replacements:
            if search in decoded:
                decoded = decoded.replace(search, replace)
                modified = True
                print(f"Replaced '{search}' -> '{replace}' in {os.path.relpath(filepath, final_repo)}")
                
        if modified:
            with open(filepath, 'w', encoding=current_encoding, newline='') as f:
                f.write(decoded)
            return True
            
    except Exception as e:
        print(f"Error processing {filepath}: {e}")
        
    return False

if __name__ == "__main__":
    print("Starting fast branding check and replacement for Sierra Estates...")
    
    total_files = 0
    modified_files = 0
    
    # Process active directories
    for active_dir in active_dirs:
        if not os.path.exists(active_dir):
            print(f"Directory does not exist: {active_dir}")
            continue
            
        print(f"Scanning active folder: {active_dir}")
        for root, dirs, files in os.walk(active_dir):
            # Skip hidden/cache/platform-build folders
            dirs[:] = [d for d in dirs if not d.startswith('.') and d not in ['node_modules', 'dist', 'build', 'gradle', 'android', 'ios']]
            
            for file in files:
                # Only process text files (code, configs, markdown)
                ext = os.path.splitext(file)[1].lower()
                if ext in ['.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.py', '.txt', '.css', '.html', '.rules', '.yml', '.yaml']:
                    filepath = os.path.join(root, file)
                    total_files += 1
                    if replace_branding_in_file(filepath):
                        modified_files += 1
                        
    # Process root README.md
    readme_path = os.path.join(final_repo, "README.md")
    if os.path.exists(readme_path):
        total_files += 1
        if replace_branding_in_file(readme_path):
            modified_files += 1
            
    print(f"\nFast branding replacement complete. Checked {total_files} files, updated {modified_files} files.")
