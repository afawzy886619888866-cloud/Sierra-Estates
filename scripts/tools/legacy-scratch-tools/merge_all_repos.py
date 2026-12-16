import json
import os
import subprocess
import shutil

# A plaintext GitHub token used to live here. Read it from the environment
# instead, and fail fast rather than running with no credential.
TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
if not TOKEN:
    raise SystemExit("GITHUB_TOKEN is not set; this legacy scratch tool needs a repo-scoped token.")
WORKSPACE_DIR = r"C:\Users\sierr\.gemini\antigravity-ide\scratch\repos_temp"

if not os.path.exists(WORKSPACE_DIR):
    os.makedirs(WORKSPACE_DIR)

# Load repos
with open(r"C:\Users\sierr\.gemini\antigravity-ide\scratch\repos.json", "r") as f:
    repos = json.load(f)

for repo in repos:
    full_name = repo["full_name"]
    clone_url = repo["clone_url"].replace("https://", f"https://{TOKEN}@")
    repo_name = repo["name"]
    default_branch = repo["default_branch"]
    
    print(f"--- Processing {full_name} ---")
    repo_path = os.path.join(WORKSPACE_DIR, repo_name)
    
    if os.path.exists(repo_path):
        shutil.rmtree(repo_path)
        
    print(f"Cloning {full_name}...")
    subprocess.run(["git", "clone", clone_url, repo_path], check=False)
    
    if not os.path.exists(repo_path):
        print(f"Failed to clone {full_name}")
        continue
        
    os.chdir(repo_path)
    
    # Configure git to avoid prompt
    subprocess.run(["git", "config", "user.name", "Sierra Estates AI Bot"], check=False)
    subprocess.run(["git", "config", "user.email", "bot@sierraestates.com"], check=False)
    
    # Fetch all branches
    subprocess.run(["git", "fetch", "--all"], check=False)
    
    # Get all remote branches
    result = subprocess.run(["git", "branch", "-r"], capture_output=True, text=True)
    branches = [b.strip() for b in result.stdout.split('\n') if b.strip() and '->' not in b]
    
    for branch in branches:
        if not branch.startswith("origin/"):
            continue
            
        branch_name = branch.replace("origin/", "")
        
        if branch_name == default_branch or branch_name == "HEAD":
            continue
            
        print(f"Merging {branch_name} into {default_branch}...")
        
        # Checkout default branch
        subprocess.run(["git", "checkout", default_branch], check=False)
        subprocess.run(["git", "pull", "origin", default_branch], check=False)
        
        # Merge the sub-branch using 'theirs' strategy to automatically resolve conflicts
        merge_res = subprocess.run(["git", "merge", branch, "-m", f"Auto-merge {branch_name} into {default_branch}", "--strategy-option", "theirs"], check=False)
        
        if merge_res.returncode != 0:
            print(f"Merge failed for {branch_name}. Aborting merge.")
            subprocess.run(["git", "merge", "--abort"], check=False)
            continue
            
        print(f"Pushing merged {default_branch}...")
        push_res = subprocess.run(["git", "push", "origin", default_branch], check=False)
        
        if push_res.returncode == 0:
            print(f"Deleting remote branch {branch_name}...")
            subprocess.run(["git", "push", "origin", f"--delete", branch_name], check=False)

    print(f"Finished processing {full_name}\n")
    
print("All repositories processed.")
