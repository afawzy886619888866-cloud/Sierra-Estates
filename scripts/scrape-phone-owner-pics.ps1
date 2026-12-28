param(
    [int]$MaxPullPerFolder = 300,
    [int]$MaxOcrFiles = 0
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$PicsDir = Join-Path $Root "data\phone-owner-pics"
$StateFile = Join-Path $Root "workflows\.state\phone-owner-ocr-state.json"
$LogFile = Join-Path $Root "workflows\.state\phone-owner-ocr.log"
$OcrScript = Join-Path $PSScriptRoot "ocr-owner-pics.ps1"

if (-not (Test-Path $PicsDir)) { New-Item -ItemType Directory -Path $PicsDir -Force | Out-Null }
$stateDir = Split-Path -Parent $LogFile
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Path $stateDir -Force | Out-Null }

function Write-Log([string]$msg) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
}

Write-Log "=== Phone Owner Pics Scraper Started ==="

# Load already processed keys to avoid re-pulling
$processedKeys = New-Object System.Collections.Generic.HashSet[string]
if (Test-Path $StateFile) {
    try {
        $raw = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($raw.processed) {
            foreach ($prop in $raw.processed.PSObject.Properties) {
                [void]$processedKeys.Add($prop.Name)
            }
        }
    } catch {}
}

$shell = New-Object -ComObject Shell.Application
$thisPC = $shell.Namespace(17)
$phone = $null

foreach ($item in $thisPC.Items()) {
    if ($item.Type -match "Mobile Phone|Portable Device" -or $item.Name -match "S25|Galaxy|SM-S731|S24|Ultra|Samsung|Android|Phone|أحمد|Ahmed") {
        $phone = $item
        break
    }
}

$pulled = 0
if ($phone) {
    Write-Log "Detected USB phone: $($phone.Name)"
    $destShell = $shell.Namespace($PicsDir)

    function Get-Sub($folderObj, [string]$name) {
        if (-not $folderObj) { return $null }
        foreach ($it in $folderObj.Items()) {
            if ($it.IsFolder -and $it.Name -eq $name) { return $it.GetFolder }
        }
        return $null
    }

    function Pull-FromFolder($srcFolder, [string]$label) {
        if (-not $srcFolder) { return }
        Write-Log "Scanning phone folder: $label"
        $countInFolder = 0
        $items = @($srcFolder.Items())
        # Process newest / reverse order first if possible
        for ($i = $items.Count - 1; $i -ge 0; $i--) {
            if ($MaxPullPerFolder -gt 0 -and $countInFolder -ge $MaxPullPerFolder) { break }
            $it = $items[$i]
            if ($it.IsFolder) { continue }
            $name = [string]$it.Name
            $type = [string]$it.Type
            $isImage = ($name -match '\.(jpg|jpeg|png|webp)$') -or ($type -match 'Image|JPEG|PNG|JPG|WEBP|Picture|صورة')
            if (-not $isImage) { continue }
            $key = "$name|$($it.Size)"
            if ($processedKeys.Contains($key)) { continue }
            $alreadyStaged = Get-ChildItem -LiteralPath $PicsDir -Filter "$name*" -File -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($alreadyStaged) { continue }

            $destShell.CopyHere($it, 4 + 16 + 512 + 1024)
            $timeout = 20
            $copiedFile = $null
            while (-not $copiedFile -and $timeout -gt 0) {
                Start-Sleep -Milliseconds 150
                $copiedFile = Get-ChildItem -LiteralPath $PicsDir -Filter "$name*" -File -ErrorAction SilentlyContinue | Select-Object -First 1
                $timeout--
            }
            if ($copiedFile) {
                $script:pulled++
                $countInFolder++
            }
        }
        Write-Log "  Pulled $countInFolder new image(s) from $label"
    }

    foreach ($storage in $phone.GetFolder.Items()) {
        $sName = $storage.Name
        if ($sName -notmatch "Internal storage") { continue }
        $sFolder = $storage.GetFolder

        $pics = Get-Sub $sFolder "Pictures"
        Pull-FromFolder (Get-Sub $pics "Screenshots") "$sName/Pictures/Screenshots"
        Pull-FromFolder (Get-Sub $pics "WhatsApp") "$sName/Pictures/WhatsApp"

        $dcim = Get-Sub $sFolder "DCIM"
        Pull-FromFolder (Get-Sub $dcim "Screenshots") "$sName/DCIM/Screenshots"

        $android = Get-Sub $sFolder "Android"
        $media = Get-Sub $android "media"
        $waPkg = Get-Sub $media "com.whatsapp"
        $waApp = Get-Sub $waPkg "WhatsApp"
        $waMedia = Get-Sub $waApp "Media"
        Pull-FromFolder (Get-Sub $waMedia "WhatsApp Images") "$sName/WhatsApp Images"
    }
} else {
    Write-Log "No USB phone connected right now; running OCR on already-staged images in $PicsDir."
}

Write-Log "Total pulled this run: $pulled. Running Windows Built-in OCR (ar-SA + en-US)..."
$ocrOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $OcrScript -Folder $PicsDir -MaxFiles $MaxOcrFiles 2>&1
foreach ($line in $ocrOut) {
    Write-Log "  [OCR] $line"
}

Write-Log "Fetching all owner contacts from active WhatsApp lines (4 numbers)..."
$waFetcher = Join-Path $PSScriptRoot "fetch-all-owner-contacts.mjs"
if (Test-Path $waFetcher) {
    $waOut = & node $waFetcher 2>&1
    foreach ($line in $waOut) {
        Write-Log "  [WhatsApp] $line"
    }
}

# Consolidate Phone OCR numbers + WhatsApp Contacts into all-scraped-owner-numbers.csv
$consolidatedPath = Join-Path $Root "data\all-scraped-owner-numbers.csv"
$masterMap = @{}

$ocrCsv = Join-Path $Root "data\owner-numbers-from-pics.csv"
if (Test-Path $ocrCsv) {
    Import-Csv $ocrCsv -Encoding UTF8 | ForEach-Object {
        $ph = $_.Phone
        if ($ph -and -not $masterMap.ContainsKey($ph)) {
            $masterMap[$ph] = [PSCustomObject]@{
                Phone = $ph
                Source = "Phone_Screenshots_OCR"
                Name = ""
                Line = ""
                Details = $_.SourceFile
                DetectedAt = $_.DetectedAt
            }
        }
    }
}

$waCsv = Join-Path $Root "data\owner-whatsapp-contacts.csv"
if (Test-Path $waCsv) {
    Import-Csv $waCsv -Encoding UTF8 | ForEach-Object {
        $ph = $_.Phone_Number
        if ($ph) {
            if ($masterMap.ContainsKey($ph)) {
                $item = $masterMap[$ph]
                $item.Source = "$($item.Source);WhatsApp_Contacts"
                if (-not $item.Name) { $item.Name = $_.Contact_Name }
                if (-not $item.Line) { $item.Line = $_.Line }
            } else {
                $masterMap[$ph] = [PSCustomObject]@{
                    Phone = $ph
                    Source = "WhatsApp_Contacts"
                    Name = $_.Contact_Name
                    Line = $_.Line
                    Details = $_.Last_Message_Snippet
                    DetectedAt = (Get-Date -Format "yyyy-MM-dd HH:mm:ss")
                }
            }
        }
    }
}

if ($masterMap.Count -gt 0) {
    $masterMap.Values | Export-Csv -Path $consolidatedPath -NoTypeInformation -Encoding UTF8
    Write-Log "Consolidated $($masterMap.Count) unique owner numbers -> $consolidatedPath"
}

Write-Log "=== Phone Owner Pics & WhatsApp Contacts Scraper Finished ==="
