param(
    [string]$Folder = "H:\Sierra Estates\data\phone-owner-pics",
    [string]$OutCsv = "H:\Sierra Estates\data\owner-numbers-from-pics.csv",
    [string]$StateFile = "H:\Sierra Estates\workflows\.state\phone-owner-ocr-state.json",
    [int]$MaxFiles = 0
)

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*"
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
    $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

$langAr = New-Object Windows.Globalization.Language("ar-SA")
$langEn = New-Object Windows.Globalization.Language("en-US")
$ocrAr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langAr)
$ocrEn = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langEn)

function Normalize-Digits([string]$text) {
    if (-not $text) { return "" }
    $map = @{
        '٠'='0'; '١'='1'; '٢'='2'; '٣'='3'; '٤'='4';
        '٥'='5'; '٦'='6'; '٧'='7'; '٨'='8'; '٩'='9';
        '۰'='0'; '۱'='1'; '۲'='2'; '۳'='3'; '۴'='4';
        '۵'='5'; '۶'='6'; '۷'='7'; '۸'='8'; '۹'='9'
    }
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $text.ToCharArray()) {
        $s = [string]$ch
        if ($map.ContainsKey($s)) { [void]$sb.Append($map[$s]) } else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function Extract-EgyptianPhones([string]$text) {
    $norm = Normalize-Digits $text
    $matches = [regex]::Matches($norm, '(?:\+?20|0020|0)?[\s\-\.]*(1[0125])(?:[\s\-\.]*\d){8}')
    $phones = New-Object System.Collections.Generic.HashSet[string]
    foreach ($m in $matches) {
        $digits = ($m.Value -replace '\D', '')
        if ($digits.StartsWith("0020") -and $digits.Length -eq 14) { $digits = "0" + $digits.Substring(4) }
        elseif ($digits.StartsWith("20") -and $digits.Length -eq 12) { $digits = "0" + $digits.Substring(2) }
        elseif ($digits.Length -eq 10 -and $digits.StartsWith("1")) { $digits = "0" + $digits }
        if ($digits -match '^01[0125]\d{8}$') {
            [void]$phones.Add($digits)
        }
    }
    return @($phones)
}

function Get-OcrText([string]$filePath) {
    try {
        $storageFile = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($filePath)) ([Windows.Storage.StorageFile])
        $stream = Await-WinRT ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

        $parts = @()
        if ($ocrAr) {
            $resAr = Await-WinRT ($ocrAr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            if ($resAr -and $resAr.Text) { $parts += $resAr.Text }
        }
        if ($ocrEn) {
            $resEn = Await-WinRT ($ocrEn.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            if ($resEn -and $resEn.Text) { $parts += $resEn.Text }
        }
        $stream.Dispose()
        $bitmap.Dispose()
        return ($parts -join "`n")
    } catch {
        return ""
    }
}

$stateDir = Split-Path -Parent $StateFile
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Path $stateDir -Force | Out-Null }
$outDir = Split-Path -Parent $OutCsv
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }

$processed = @{}
if (Test-Path $StateFile) {
    try {
        $rawState = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($rawState.processed) {
            foreach ($prop in $rawState.processed.PSObject.Properties) {
                $processed[$prop.Name] = $prop.Value
            }
        }
    } catch {}
}

$existingPhones = New-Object System.Collections.Generic.HashSet[string]
if (Test-Path $OutCsv) {
    try {
        $csvRows = Import-Csv -Path $OutCsv -Encoding UTF8
        foreach ($r in $csvRows) {
            if ($r.Phone) { [void]$existingPhones.Add($r.Phone.Trim()) }
        }
    } catch {}
} else {
    "Phone,Phone_E164,Keyword_Matched,Source_Image,Extracted_At,OCR_Snippet" | Out-File -FilePath $OutCsv -Encoding UTF8
}

if (-not (Test-Path $Folder)) {
    Write-Host "Folder not found: $Folder"
    exit 0
}

$images = Get-ChildItem -Path $Folder -Recurse -File | Where-Object { $_.Extension -match '^\.(jpg|jpeg|png|webp)$' }
$ownerPattern = '(?i)\bowners?\b|مالك|المالك|ملاك|صاحب\s+الشقة|صاحب\s+الوحدة|من\s+المالك'

$scanned = 0
$matchedPics = 0
$newPhones = 0

foreach ($img in $images) {
    if ($MaxFiles -gt 0 -and $scanned -ge $MaxFiles) { break }
    $key = "$($img.Name)|$($img.Length)"
    if ($processed.ContainsKey($key)) { continue }

    $scanned++
    $ocrText = Get-OcrText $img.FullName
    $combined = "$($img.Name)`n$ocrText"
    $kwMatch = [regex]::Match($combined, $ownerPattern)
    $isOwner = $kwMatch.Success

    $phonesFound = @()
    if ($isOwner) {
        $matchedPics++
        $phonesFound = Extract-EgyptianPhones $ocrText
        $snippet = (($ocrText -replace '[\r\n]+', ' ') -replace '"', "'").Trim()
        if ($snippet.Length -gt 180) { $snippet = $snippet.Substring(0, 180) }
        $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")

        foreach ($p in $phonesFound) {
            if (-not $existingPhones.Contains($p)) {
                [void]$existingPhones.Add($p)
                $e164 = "+2" + $p
                $line = "`"$p`",`"$e164`",`"$($kwMatch.Value)`",`"$($img.Name)`",`"$ts`",`"$snippet`""
                Add-Content -Path $OutCsv -Value $line -Encoding UTF8
                $newPhones++
                Write-Host "  [OWNER PHONE] $p ($($kwMatch.Value)) <- $($img.Name)" -ForegroundColor Green
            }
        }
    }

    $processed[$key] = @{
        at = (Get-Date).ToString("s")
        ownerMatch = $isOwner
        phones = ($phonesFound -join ";")
    }
}

$stateObj = @{
    lastRun = (Get-Date).ToString("s")
    totalProcessed = $processed.Count
    processed = $processed
}
$stateObj | ConvertTo-Json -Depth 4 | Set-Content -Path $StateFile -Encoding UTF8

Write-Host "OCR Complete: scanned=$scanned new images, owner_pics=$matchedPics, new_owner_phones=$newPhones" -ForegroundColor Cyan
