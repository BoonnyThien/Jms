use serde::{Deserialize, Serialize};

/// Structured text extraction output returned by screen region OCR.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OcrCaptureResult {
    pub text: String,
    pub lines: Vec<String>,
    pub language: String,
    #[serde(default)]
    pub available_languages: Vec<String>,
}

fn parse_ocr_json(raw_stdout: &str) -> Result<OcrCaptureResult, String> {
    let trimmed = raw_stdout.trim().trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("Không nhận được dữ liệu từ bộ nhận diện chữ (OCR).".to_string());
    }

    if let Ok(parsed) = serde_json::from_str::<OcrCaptureResult>(trimmed) {
        return Ok(parsed);
    }

    if let Some(last_line) = trimmed
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'))
    {
        if let Ok(parsed) = serde_json::from_str::<OcrCaptureResult>(last_line.trim()) {
            return Ok(parsed);
        }
    }

    Err(format!(
        "Không thể phân tích kết quả OCR trả về: {}",
        trimmed.chars().take(180).collect::<String>()
    ))
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::{parse_ocr_json, OcrCaptureResult};
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    fn ensure_ocr_script_file() -> Result<PathBuf, String> {
        let script_path = std::env::temp_dir().join("jms_screen_ocr_v2.ps1");
        let mut expected = Vec::with_capacity(WINDOWS_OCR_SCRIPT.len() + 3);
        // UTF-8 BOM so Windows PowerShell 5.1 always parses UTF-8 strings cleanly.
        expected.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        expected.extend_from_slice(WINDOWS_OCR_SCRIPT.as_bytes());

        let needs_write = match fs::read(&script_path) {
            Ok(existing) => existing != expected,
            Err(_) => true,
        };
        if needs_write {
            fs::write(&script_path, &expected)
                .map_err(|err| format!("Không thể ghi script OCR tạm thời: {err}"))?;
        }
        Ok(script_path)
    }

    const WINDOWS_OCR_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class JmsScreenOcrPrep {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern bool BitBlt(
        IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest,
        IntPtr hdcSrc, int xSrc, int ySrc, int rop);

    private const int SRCCOPY_CAPTUREBLT = 0x00CC0020 | 0x40000000;

    public static Bitmap CaptureScreen(int x, int y, int width, int height) {
        var bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        IntPtr screenDc = GetDC(IntPtr.Zero);
        if (screenDc == IntPtr.Zero) {
            using (var g = Graphics.FromImage(bmp)) {
                g.CopyFromScreen(x, y, 0, 0, bmp.Size, CopyPixelOperation.SourceCopy);
            }
            return bmp;
        }
        try {
            using (var g = Graphics.FromImage(bmp)) {
                IntPtr destDc = g.GetHdc();
                try {
                    bool ok = BitBlt(destDc, 0, 0, width, height, screenDc, x, y, SRCCOPY_CAPTUREBLT);
                    if (!ok) {
                        g.ReleaseHdc(destDc);
                        destDc = IntPtr.Zero;
                        g.CopyFromScreen(x, y, 0, 0, bmp.Size, CopyPixelOperation.SourceCopy);
                    }
                } finally {
                    if (destDc != IntPtr.Zero) {
                        g.ReleaseHdc(destDc);
                    }
                }
            }
        } finally {
            ReleaseDC(IntPtr.Zero, screenDc);
        }
        return bmp;
    }

    public static double AverageLuminance(Bitmap bmp) {
        var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
        var data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try {
            int bytes = Math.Abs(data.Stride) * bmp.Height;
            byte[] buf = new byte[bytes];
            Marshal.Copy(data.Scan0, buf, 0, bytes);
            double sum = 0;
            int count = 0;
            int stepY = Math.Max(1, bmp.Height / 40);
            int stepX = Math.Max(1, bmp.Width / 40);
            for (int y = 0; y < bmp.Height; y += stepY) {
                int row = y * data.Stride;
                for (int x = 0; x < bmp.Width; x += stepX) {
                    int idx = row + x * 4;
                    double lum = 0.114 * buf[idx] + 0.587 * buf[idx + 1] + 0.299 * buf[idx + 2];
                    sum += lum;
                    count++;
                }
            }
            return count > 0 ? sum / count : 255.0;
        } finally {
            bmp.UnlockBits(data);
        }
    }

    public static Color SampleEdgeColor(Bitmap bmp) {
        var c1 = bmp.GetPixel(0, 0);
        var c2 = bmp.GetPixel(Math.Max(0, bmp.Width - 1), 0);
        var c3 = bmp.GetPixel(0, Math.Max(0, bmp.Height - 1));
        var c4 = bmp.GetPixel(Math.Max(0, bmp.Width - 1), Math.Max(0, bmp.Height - 1));
        return Color.FromArgb(
            255,
            (c1.R + c2.R + c3.R + c4.R) / 4,
            (c1.G + c2.G + c3.G + c4.G) / 4,
            (c1.B + c2.B + c3.B + c4.B) / 4
        );
    }

    public static Bitmap ScaleAndPad(Bitmap src, double scale, int pad, Color bg) {
        int dstW = Math.Min(2800, Math.Max(1, (int)Math.Round(src.Width * scale)));
        int dstH = Math.Min(2200, Math.Max(1, (int)Math.Round(src.Height * scale)));
        var dst = new Bitmap(dstW + pad * 2, dstH + pad * 2, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(dst)) {
            g.Clear(bg);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.DrawImage(src, pad, pad, dstW, dstH);
        }
        return dst;
    }

    public static Bitmap ToHighContrastGray(Bitmap src, bool invert) {
        var dst = new Bitmap(src.Width, src.Height, PixelFormat.Format32bppArgb);
        var rect = new Rectangle(0, 0, src.Width, src.Height);
        var srcData = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var dstData = dst.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try {
            int bytes = Math.Abs(srcData.Stride) * src.Height;
            byte[] buf = new byte[bytes];
            Marshal.Copy(srcData.Scan0, buf, 0, bytes);
            byte minL = 255, maxL = 0;
            for (int i = 0; i < bytes; i += 4) {
                byte l = (byte)(0.114 * buf[i] + 0.587 * buf[i + 1] + 0.299 * buf[i + 2]);
                if (l < minL) minL = l;
                if (l > maxL) maxL = l;
            }
            double span = Math.Max(1.0, maxL - minL);
            for (int i = 0; i < bytes; i += 4) {
                double l = 0.114 * buf[i] + 0.587 * buf[i + 1] + 0.299 * buf[i + 2];
                double norm = (l - minL) / span;
                if (invert) norm = 1.0 - norm;
                norm = Math.Min(1.0, Math.Max(0.0, (norm - 0.5) * 1.4 + 0.5));
                byte v = (byte)Math.Round(norm * 255.0);
                buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
            }
            Marshal.Copy(buf, 0, dstData.Scan0, bytes);
        } finally {
            src.UnlockBits(srcData);
            dst.UnlockBits(dstData);
        }
        return dst;
    }
}
"@
try {
    [JmsScreenOcrPrep]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
} catch {}

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$x = [int]$env:JMS_OCR_X
$y = [int]$env:JMS_OCR_Y
$w = [Math]::Max(4, [int]$env:JMS_OCR_W)
$h = [Math]::Max(4, [int]$env:JMS_OCR_H)
$preferredLang = if ($env:JMS_OCR_LANG) { $env:JMS_OCR_LANG.Trim() } else { "auto" }

$rawBmp = [JmsScreenOcrPrep]::CaptureScreen($x, $y, $w, $h)

$availableObjs = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
$availableTags = @($availableObjs | ForEach-Object { [string]$_.LanguageTag })
if ($availableObjs.Count -eq 0) {
    $rawBmp.Dispose()
    throw "Windows chưa cài gói ngôn ngữ OCR. Hãy cài ngôn ngữ trong Settings > Time & language > Language & region."
}

function Create-EngineForTag($tag) {
    if (-not $tag -or $tag -eq "auto") {
        $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if ($eng) { return $eng }
        return [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($availableObjs[0])
    }
    $match = $availableObjs | Where-Object { $_.LanguageTag -ieq $tag } | Select-Object -First 1
    if ($match) {
        return [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
    }
    return $null
}

function Run-OcrOnBitmap($bmp, $engine) {
    $ms = New-Object System.IO.MemoryStream
    try {
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $ms.ToArray()
    } finally {
        $ms.Dispose()
    }

    $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $writer = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
    $writer.WriteBytes($bytes)
    Await-WinRt ($writer.StoreAsync()) ([UInt32]) | Out-Null
    $ras.Seek(0)

    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $softBmp = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocrResult = Await-WinRt ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])

    $lines = @()
    if ($ocrResult -and $ocrResult.Lines) {
        foreach ($line in $ocrResult.Lines) {
            if ($line -and $null -ne $line.Text) {
                $trimmedLine = ([string]$line.Text).Trim()
                if ($trimmedLine.Length -gt 0) {
                    $lines += $trimmedLine
                }
            }
        }
    }
    $joined = ($lines -join "`n").Trim()
    $score = ($joined -replace '\s+', '').Length
    return [PSCustomObject]@{
        text = $joined
        lines = $lines
        score = $score
        language = if ($engine.RecognizerLanguage) { [string]$engine.RecognizerLanguage.LanguageTag } else { "unknown" }
    }
}

$avgLum = [JmsScreenOcrPrep]::AverageLuminance($rawBmp)
$edgeColor = [JmsScreenOcrPrep]::SampleEdgeColor($rawBmp)

# Adaptive upscaling so even tiny 9-12px UI labels, numbers, and subtitles recognize crisply.
$scale = if ($h -lt 64 -or $w -lt 240) { 3.0 } elseif ($w -lt 1100 -and $h -lt 750) { 2.0 } else { 1.0 }
$scaledBmp = [JmsScreenOcrPrep]::ScaleAndPad($rawBmp, $scale, 20, $edgeColor)
$rawBmp.Dispose()

$engines = @()
if ($preferredLang -and $preferredLang -ne "auto") {
    $chosen = Create-EngineForTag $preferredLang
    if ($chosen) { $engines += $chosen }
}
if ($engines.Count -eq 0) {
    $primary = Create-EngineForTag "auto"
    if ($primary) { $engines += $primary }
    # In auto mode, if Vietnamese or Chinese OCR packs are also installed alongside en-US, include them as candidates.
    $primaryTag = if ($primary -and $primary.RecognizerLanguage) { [string]$primary.RecognizerLanguage.LanguageTag } else { "" }
    foreach ($langObj in $availableObjs) {
        $tag = [string]$langObj.LanguageTag
        if ($tag -ine $primaryTag -and ($tag -like "vi*" -or $tag -like "zh*")) {
            $alt = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)
            if ($alt) { $engines += $alt }
        }
    }
}

$best = [PSCustomObject]@{
    text = ""
    lines = @()
    score = -1
    language = if ($engines.Count -gt 0 -and $engines[0].RecognizerLanguage) { [string]$engines[0].RecognizerLanguage.LanguageTag } else { "unknown" }
}

$invBmp = $null
$grayBmp = $null
try {
    $primaryEngine = $engines[0]
    $isDark = $avgLum -lt 140.0

    if ($isDark) {
        # Dark mode / light text on dark background: try inverted high-contrast first, then natural
        $invBmp = [JmsScreenOcrPrep]::ToHighContrastGray($scaledBmp, $true)
        $cand1 = Run-OcrOnBitmap $invBmp $primaryEngine
        if ($cand1.score -gt $best.score) { $best = $cand1 }

        $cand2 = Run-OcrOnBitmap $scaledBmp $primaryEngine
        if ($cand2.score -gt $best.score) { $best = $cand2 }
    } else {
        # Light mode / mixed images: try natural first, then contrast-enhanced grayscale, then inverted fallback
        $cand1 = Run-OcrOnBitmap $scaledBmp $primaryEngine
        if ($cand1.score -gt $best.score) { $best = $cand1 }

        if ($best.score -lt 4) {
            $grayBmp = [JmsScreenOcrPrep]::ToHighContrastGray($scaledBmp, $false)
            $cand2 = Run-OcrOnBitmap $grayBmp $primaryEngine
            if ($cand2.score -gt $best.score) { $best = $cand2 }
        }
        if ($best.score -eq 0) {
            $invBmp = [JmsScreenOcrPrep]::ToHighContrastGray($scaledBmp, $true)
            $cand3 = Run-OcrOnBitmap $invBmp $primaryEngine
            if ($cand3.score -gt $best.score) { $best = $cand3 }
        }
    }

    # Try secondary installed OCR languages (e.g. vi-VN / zh-Hans-CN) when auto mode has multiple packs
    if ($engines.Count -gt 1) {
        $bestBmp = if ($isDark -and $invBmp) { $invBmp } else { $scaledBmp }
        for ($i = 1; $i -lt $engines.Count; $i++) {
            $altCand = Run-OcrOnBitmap $bestBmp $engines[$i]
            # Prefer Vietnamese/CJK candidate if it finds at least as many characters or detects non-ASCII diacritics/CJK
            $hasUnicodeLetters = $altCand.text -match '[^\x00-\x7F]'
            if ($altCand.score -gt $best.score -or ($hasUnicodeLetters -and $altCand.score -ge [Math]::Max(1, $best.score - 2))) {
                $best = $altCand
            }
        }
    }
} finally {
    if ($scaledBmp) { $scaledBmp.Dispose() }
    if ($invBmp) { $invBmp.Dispose() }
    if ($grayBmp) { $grayBmp.Dispose() }
}

$payload = [PSCustomObject]@{
    text = [string]$best.text
    lines = @($best.lines)
    language = [string]$best.language
    availableLanguages = @($availableTags)
}
Write-Output ($payload | ConvertTo-Json -Compress -Depth 3)
"#;

    pub fn capture_region_text(
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        preferred_language: Option<&str>,
    ) -> Result<OcrCaptureResult, String> {
        let script_path = ensure_ocr_script_file()?;
        let lang = preferred_language
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("auto");

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .env("JMS_OCR_X", x.to_string())
            .env("JMS_OCR_Y", y.to_string())
            .env("JMS_OCR_W", width.to_string())
            .env("JMS_OCR_H", height.to_string())
            .env("JMS_OCR_LANG", lang)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|err| format!("Không thể khởi chạy bộ OCR Windows: {err}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            return Err(format!(
                "Nhận diện chữ (OCR) thất bại: {}",
                if detail.is_empty() {
                    format!("exit code {:?}", output.status.code())
                } else {
                    detail
                }
            ));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        parse_ocr_json(&stdout)
    }
}

#[cfg(not(target_os = "windows"))]
mod non_win_impl {
    use super::OcrCaptureResult;
    use std::process::Command;
    use std::time::{SystemTime, UNIX_EPOCH};

    pub fn capture_region_text(
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        preferred_language: Option<&str>,
    ) -> Result<OcrCaptureResult, String> {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let temp_path = std::env::temp_dir().join(format!("jms_ocr_{ts}.png"));
        let path_str = temp_path.to_string_lossy().into_owned();

        let geometry_grim = format!("{x},{y} {width}x{height}");
        let geometry_magick = format!("{width}x{height}+{x}+{y}");
        let geometry_scrot = format!("{x},{y},{width},{height}");

        let captured = Command::new("grim")
            .args(["-g", &geometry_grim, &path_str])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            || Command::new("import")
                .args(["-window", "root", "-crop", &geometry_magick, &path_str])
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
            || Command::new("scrot")
                .args(["-a", &geometry_scrot, &path_str])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);

        if !captured || !temp_path.exists() {
            let _ = std::fs::remove_file(&temp_path);
            return Err(
                "Trên Linux cần cài `grim` (Wayland) hoặc `imagemagick`/`scrot` và `tesseract` để cắt text."
                    .to_string(),
            );
        }

        let mut cmd = Command::new("tesseract");
        cmd.args([&path_str, "stdout", "--psm", "6"]);
        if let Some(lang) = preferred_language
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
        {
            cmd.args(["-l", lang]);
        }

        let output = cmd.output();
        let _ = std::fs::remove_file(&temp_path);

        let output = output.map_err(|err| {
            format!("Không tìm thấy lệnh `tesseract` để nhận diện chữ trên Linux: {err}")
        })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!("Tesseract OCR thất bại: {stderr}"));
        }

        let raw_text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let lines: Vec<String> = raw_text
            .lines()
            .map(|l| l.trim_end().to_string())
            .filter(|l| !l.is_empty())
            .collect();

        Ok(OcrCaptureResult {
            text: lines.join("\n"),
            lines,
            language: preferred_language.unwrap_or("tesseract").to_string(),
            available_languages: vec!["tesseract".to_string()],
        })
    }
}

/// Capture the specified screen rectangle (in physical screen pixels) and run native OS OCR.
pub fn capture_region_text(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    preferred_language: Option<&str>,
) -> Result<OcrCaptureResult, String> {
    if width < 4 || height < 4 {
        return Err("Vùng chọn quá nhỏ để nhận diện chữ (tối thiểu 4×4 px).".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        win_impl::capture_region_text(x, y, width, height, preferred_language)
    }

    #[cfg(not(target_os = "windows"))]
    {
        non_win_impl::capture_region_text(x, y, width, height, preferred_language)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_compact_ocr_json_with_bom_and_multiline_text() {
        let raw = "\u{feff}{\"text\":\"123456789012\\n987654321098\",\"lines\":[\"123456789012\",\"987654321098\"],\"language\":\"en-US\",\"availableLanguages\":[\"en-US\",\"vi-VN\"]}\r\n";
        let parsed = parse_ocr_json(raw).expect("valid OCR JSON should parse");
        assert_eq!(parsed.language, "en-US");
        assert_eq!(parsed.lines, vec!["123456789012", "987654321098"]);
        assert_eq!(parsed.available_languages, vec!["en-US", "vi-VN"]);
        assert_eq!(parsed.text, "123456789012\n987654321098");
    }

    #[test]
    fn rejects_tiny_capture_regions() {
        let err = capture_region_text(0, 0, 2, 2, None).unwrap_err();
        assert!(err.contains("quá nhỏ"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn captures_screen_text_with_windows_ocr() {
        let res = capture_region_text(0, 0, 320, 140, Some("auto"))
            .expect("Windows native OCR capture should succeed");
        assert!(!res.language.is_empty());
        assert!(!res.available_languages.is_empty());
    }
}
