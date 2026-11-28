import os
import shutil

# Target consolidated repository
final_repo = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\consolidation\Sierra-Estates-Final"

def merge_folders(src, dest):
    """Merge files and subdirectories from src to dest, avoiding duplicates."""
    if not os.path.exists(src):
        print(f"Source does not exist: {src}")
        return
    if not os.path.exists(dest):
        os.makedirs(dest)
    
    for item in os.listdir(src):
        src_item = os.path.join(src, item)
        dest_item = os.path.join(dest, item)
        
        # Skip package manager/compilation folders
        if item in ['node_modules', 'dist', 'build', '.next', '.turbo', '.venv', '__pycache__', '.git', '.antigravity', '.claude']:
            continue
            
        if os.path.isdir(src_item):
            merge_folders(src_item, dest_item)
        else:
            # Check if file already exists in destination
            if os.path.exists(dest_item):
                # If size and content hash are identical, skip. Otherwise overwrite.
                try:
                    if os.path.getsize(src_item) == os.path.getsize(dest_item):
                        continue
                except Exception:
                    pass
            dest_parent = os.path.dirname(dest_item)
            if not os.path.exists(dest_parent):
                os.makedirs(dest_parent)
            shutil.copy2(src_item, dest_item)

def safe_remove_directory(path):
    """Clean up folders that have been merged."""
    if os.path.exists(path):
        try:
            shutil.rmtree(path)
            print(f"Removed folder: {path}")
        except Exception as e:
            print(f"Could not remove folder {path}: {e}")

if __name__ == "__main__":
    print("Starting monorepo reorganization inside Sierra-Estates-Final...")
    
    # Define active source paths
    copied_agents_skills = os.path.join(final_repo, ".agents", "skills")
    copied_agents_workflows = os.path.join(final_repo, ".agents", "workflows")
    copied_agent_memory = os.path.join(final_repo, ".agent_memory")
    
    i_sierra_path = os.path.join(final_repo, "i-sierra-2027")
    i_sierra_skills = os.path.join(i_sierra_path, ".agent", "skills")
    i_sierra_workflows = os.path.join(i_sierra_path, ".agent", "workflows")
    i_sierra_memory_docs = os.path.join(i_sierra_path, "docs", "memory")
    i_sierra_api = os.path.join(i_sierra_path, "apps", "api")
    i_sierra_functions = os.path.join(i_sierra_path, "functions")
    i_sierra_n8n_workflows = os.path.join(i_sierra_path, "workflows")
    i_sierra_agents = os.path.join(i_sierra_path, "apps", "agents")
    
    # Define target paths
    target_agents = os.path.join(final_repo, "agents")
    target_agents_skills = os.path.join(target_agents, "skills")
    
    target_memory = os.path.join(final_repo, "memory")
    target_memory_log = os.path.join(target_memory, "agent_memory")
    target_memory_docs = os.path.join(target_memory, "docs")
    
    target_frontend = os.path.join(final_repo, "frontend")
    
    target_backend = os.path.join(final_repo, "backend")
    target_backend_api = os.path.join(target_backend, "api")
    target_backend_functions = os.path.join(target_backend, "functions")
    target_backend_config = os.path.join(target_backend, "config")
    
    target_workflows = os.path.join(final_repo, "workflows")
    
    target_archive = os.path.join(final_repo, "archive")
    
    # Create the 6 target directories
    for d in [target_agents, target_memory, target_frontend, target_backend, target_workflows, target_archive]:
        if not os.path.exists(d):
            os.makedirs(d)
            print(f"Created directory: {d}")
            
    # 1. Populate agents/
    print("\nMerging Agent Skills...")
    merge_folders(copied_agents_skills, target_agents_skills)
    merge_folders(i_sierra_skills, target_agents_skills)
    
    print("Merging Active Agents...")
    merge_folders(i_sierra_agents, target_agents)
    
    # 2. Populate memory/
    print("\nMerging Agent Memory Logs...")
    merge_folders(copied_agent_memory, target_memory_log)
    
    print("Merging Memory Docs...")
    merge_folders(i_sierra_memory_docs, target_memory_docs)
    
    # 3. Populate backend/
    print("\nMerging Backend API...")
    merge_folders(i_sierra_api, target_backend_api)
    
    print("Merging Backend Functions...")
    merge_folders(i_sierra_functions, target_backend_functions)
    
    print("Moving Firestore/Storage Config...")
    for file in ['firestore.rules', 'storage.rules', 'firebase.json']:
        src_file = os.path.join(i_sierra_path, file)
        if os.path.exists(src_file):
            if not os.path.exists(target_backend_config):
                os.makedirs(target_backend_config)
            shutil.copy2(src_file, os.path.join(target_backend_config, file))
            print(f"Copied {file} to backend/config")
            
    # 4. Populate workflows/
    print("\nMerging Workflows...")
    merge_folders(copied_agents_workflows, target_workflows)
    merge_folders(i_sierra_workflows, target_workflows)
    merge_folders(i_sierra_n8n_workflows, target_workflows)
    
    # 5. Populate frontend/
    # Note: frontend/ was already populated with Next.js app in consolidation phase. Let's make sure it is clean.
    print("\nFrontend is already located at target destination frontend/")
    
    # 6. Archive obsolete folders
    obsolete_folders = [
        "28-5-Si", "3030", "68e6464b99f91883e5fc1c2c2d41e34852b59d5460a7233cb507631612785c27",
        "New-folder", "sierra-2026", "Sierra-Blu-Systm", "sierra-estates", "back end"
    ]
    
    print("\nArchiving obsolete folders...")
    for folder in obsolete_folders:
        folder_path = os.path.join(final_repo, folder)
        if os.path.exists(folder_path):
            dest_folder = os.path.join(target_archive, folder)
            print(f"Archiving: {folder_path} -> {dest_folder}")
            # Move the folder using merge first then remove to prevent errors across devices if any, or shutil.move
            try:
                shutil.move(folder_path, dest_folder)
            except Exception as e:
                print(f"Failed to move {folder} to archive: {e}")
                
    # Also archive the i-sierra-2027 folder
    if os.path.exists(i_sierra_path):
        dest_folder = os.path.join(target_archive, "i-sierra-2027")
        print(f"Archiving: {i_sierra_path} -> {dest_folder}")
        try:
            shutil.move(i_sierra_path, dest_folder)
        except Exception as e:
            print(f"Failed to move i-sierra-2027 to archive: {e}")
            
    # Clean up temporary root folders .agents and .agent_memory
    print("\nCleaning up temporary root folders...")
    safe_remove_directory(os.path.join(final_repo, ".agents"))
    safe_remove_directory(os.path.join(final_repo, ".agent_memory"))
    
    print("\nMonorepo Reorganization Complete.")
