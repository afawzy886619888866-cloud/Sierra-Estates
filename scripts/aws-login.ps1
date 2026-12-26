#!/usr/bin/env pwsh
# Project-local AWS CLI browser login for Sierra Estates.
# Keeps AWS CLI profile config and temporary login cache under ignored .aws-local/.
# This script does not create IAM users, keys, policies, or AWS resources.

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$stateRoot = Join-Path $projectRoot '.aws-local'
$configPath = Join-Path $stateRoot 'config'
$cachePath = Join-Path $stateRoot 'login-cache'
$awsExe = 'C:\Program Files\Amazon\AWSCLIV2\aws.exe'
$profile = 'sierra-estates'
$region = 'us-east-1'

if (-not (Test-Path -LiteralPath $awsExe)) {
    throw "AWS CLI not found at $awsExe. Install or update AWS CLI before running this helper."
}

New-Item -ItemType Directory -Path $stateRoot -Force | Out-Null
New-Item -ItemType Directory -Path $cachePath -Force | Out-Null

# Keep CLI profile config and temporary browser-login credentials off C:.
$env:AWS_CONFIG_FILE = $configPath
$env:AWS_LOGIN_CACHE_DIRECTORY = $cachePath
$env:AWS_SHARED_CREDENTIALS_FILE = Join-Path $stateRoot 'credentials'
$env:AWS_PROFILE = $profile
$env:AWS_DEFAULT_REGION = $region

& $awsExe configure set region $region --profile $profile
if ($LASTEXITCODE -ne 0) {
    throw 'Could not set the project-local AWS profile region.'
}
& $awsExe configure set output json --profile $profile
if ($LASTEXITCODE -ne 0) {
    throw 'Could not set the project-local AWS profile output format.'
}

Write-Host "Starting AWS browser sign-in for profile '$profile' in $region."
Write-Host 'Complete sign-in in your browser. This will not create or modify AWS resources.'
& $awsExe login --profile $profile --region $region
if ($LASTEXITCODE -ne 0) {
    throw 'AWS browser sign-in did not complete. Re-run this helper to try again.'
}

Write-Host 'Checking the signed-in AWS identity...'
& $awsExe sts get-caller-identity --profile $profile --query 'Arn' --output text
if ($LASTEXITCODE -ne 0) {
    throw 'Sign-in completed, but AWS identity verification failed.'
}
Write-Host "Verified profile '$profile'. Temporary login state is kept under $stateRoot (ignored by Git)."
