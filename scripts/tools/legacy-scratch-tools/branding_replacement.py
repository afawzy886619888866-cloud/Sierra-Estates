import os

final_repo = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"

# Replacements list (order from longest to shortest / most specific to least specific)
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
    print("Starting branding check and replacement for Sierra Estates...")
    
    total_files = 0
    modified_files = 0
    
    for root, dirs, files in os.walk(final_repo):
        # Skip git metadata, legacy archive, memory logs, and workflows
        dirs[:] = [d for d in dirs if d not in ['.git', 'archive', 'memory', 'workflows', 'node_modules', '.next', '.turbo', '.venv', '__pycache__', 'dist', 'build']]
        
        for file in files:
            # Only process text files (code, configs, markdown)
            ext = os.path.splitext(file)[1].lower()
            if ext in ['.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.py', '.txt', '.css', '.html', '.rules', '.yml', '.yaml']:
                filepath = os.path.join(root, file)
                total_files += 1
                if replace_branding_in_file(filepath):
                    modified_files += 1
                    
    print(f"\nBranding replacement complete. Checked {total_files} files, updated {modified_files} files.")
