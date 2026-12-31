<?php
/**
 * Direct Songbook Sync & Referenced Audio Endpoint
 *
 * Serves .pro and .lst files from /opt/songbook and referenced backing tracks
 * from /Music (or /opt/songbook/Music fallback), replacing Nextcloud WebDAV.
 *
 * Optional future authentication hook:
 *   Validate Authorization header / API token here when auth is enabled.
 */

declare(strict_types=1);

header('Cache-Control: no-store, no-cache, must-revalidate');

$SONGBOOK_ROOT = realpath(dirname(__DIR__)) ?: '/opt/songbook';
$HAS_LOCAL_MUSIC_LIBRARY = is_dir('/Music');
$MUSIC_ROOT = $HAS_LOCAL_MUSIC_LIBRARY ? (realpath('/Music') ?: '/Music') : ($SONGBOOK_ROOT . '/Music');
$UPSTREAM_SYNC_URL = getenv('SONGBOOK_UPSTREAM_SYNC_URL') ?: 'https://earth.defariahome.com/songbook/sync.php';
$EXCLUDED_DIRS = ['web', '.git', '.agent', 'Music'];
$ALLOWED_TEXT_EXTS = ['pro', 'lst'];

function jsonResponse(array $data, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}

function errorResponse(string $message, int $status = 400): void {
    jsonResponse(['ok' => false, 'error' => $message], $status);
}

function sanitizeRelativePath(string $raw, bool $allowEmpty = false): ?string {
    $norm = str_replace('\\', '/', trim($raw));
    $norm = ltrim($norm, '/');
    if ($norm === '') {
        return $allowEmpty ? '' : null;
    }
    $parts = explode('/', $norm);
    foreach ($parts as $part) {
        if ($part === '' || $part === '.' || $part === '..' || $part[0] === '.') {
            return null;
        }
    }
    return implode('/', $parts);
}

function isExcludedSongbookPath(string $relPath, array $excludedDirs): bool {
    $first = explode('/', $relPath)[0] ?? '';
    foreach ($excludedDirs as $ex) {
        if (strcasecmp($first, $ex) === 0) {
            return true;
        }
    }
    return false;
}

function isAllowedTextFile(string $relPath, array $allowedExts): bool {
    $ext = strtolower(pathinfo($relPath, PATHINFO_EXTENSION));
    return in_array($ext, $allowedExts, true);
}

function resolveAudioPath(string $musicRoot, string $rawMusicPath): ?string {
    $norm = str_replace('\\', '/', trim($rawMusicPath));
    $norm = preg_replace('#^/?Music/#i', '', $norm);
    $rel = sanitizeRelativePath($norm);
    if ($rel === null) {
        return null;
    }
    $ext = strtolower(pathinfo($rel, PATHINFO_EXTENSION));
    $candidates = in_array($ext, ['mp3', 'flac'], true)
        ? [$rel]
        : [$rel . '.mp3', $rel . '.flac'];

    foreach ($candidates as $cand) {
        $full = $musicRoot . '/' . $cand;
        if (is_file($full) && is_readable($full)) {
            return $cand;
        }
    }
    return null;
}

function fetchUpstreamJson(string $url, int $timeoutSec = 5): ?array {
    $ctx = stream_context_create([
        'http' => ['method' => 'GET', 'timeout' => $timeoutSec, 'ignore_errors' => true],
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $raw = @file_get_contents($url, false, $ctx);
    if ($raw === false) {
        return null;
    }
    $data = json_decode($raw, true);
    return is_array($data) && !empty($data['ok']) ? $data : null;
}

function ensureUpstreamCachedAudio(string $musicRoot, string $upstreamUrl, string $rawMusicPath): ?string {
    $meta = fetchUpstreamJson($upstreamUrl . '?action=audio_meta&path=' . rawurlencode($rawMusicPath));
    if ($meta === null || empty($meta['rel_path'])) {
        return resolveAudioPath($musicRoot, $rawMusicPath);
    }
    $rel = sanitizeRelativePath($meta['rel_path']);
    if ($rel === null) {
        return null;
    }
    $full = $musicRoot . '/' . $rel;
    $remoteMd5 = $meta['md5'] ?? '';
    $upstreamMtimeSec = isset($meta['mtime_ms']) && is_numeric($meta['mtime_ms']) && (float)$meta['mtime_ms'] > 0
        ? (int) floor((float)$meta['mtime_ms'] / 1000)
        : null;
    if (is_file($full) && is_readable($full) && ($remoteMd5 === '' || md5_file($full) === $remoteMd5)) {
        if ($upstreamMtimeSec !== null) {
            $localMtime = @filemtime($full);
            if ($localMtime === false || abs($localMtime - $upstreamMtimeSec) > 2) {
                @touch($full, $upstreamMtimeSec);
            }
        }
        return $rel;
    }
    $dir = dirname($full);
    if (!is_dir($dir) && !@mkdir($dir, 0775, true)) {
        return is_file($full) ? $rel : null;
    }
    $tmp = $full . '.tmp.' . bin2hex(random_bytes(4));
    $ctx = stream_context_create([
        'http' => ['method' => 'GET', 'timeout' => 60],
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $in = @fopen($upstreamUrl . '?action=audio_get&path=' . rawurlencode($rel), 'rb', false, $ctx);
    $out = $in ? @fopen($tmp, 'wb') : false;
    if ($in && $out) {
        stream_copy_to_stream($in, $out);
        fclose($in);
        fclose($out);
        if (@filesize($tmp) > 0 && ($remoteMd5 === '' || md5_file($tmp) === $remoteMd5) && @rename($tmp, $full)) {
            if ($upstreamMtimeSec !== null) {
                @touch($full, $upstreamMtimeSec);
            }
            return $rel;
        }
    } else {
        if ($in) fclose($in);
        if ($out) fclose($out);
    }
    @unlink($tmp);
    return is_file($full) ? $rel : null;
}

function collectReferencedAudioStems(string $songbookRoot, array $excludedDirs): array {
    $files = listSongbookFiles($songbookRoot, $excludedDirs, ['pro']);
    $stems = [];
    foreach ($files as $entry) {
        if ($entry['is_dir']) {
            continue;
        }
        $content = @file_get_contents($songbookRoot . '/' . $entry['path']);
        if ($content === false) {
            continue;
        }
        if (preg_match('/\{musicpath:\s*([^}]+)\}/i', $content, $m)) {
            $norm = str_replace('\\', '/', trim($m[1]));
            $norm = preg_replace('#^/?Music/#i', '', $norm);
            $rel = sanitizeRelativePath($norm);
            if ($rel !== null) {
                $stem = strtolower(preg_replace('/\.(mp3|flac)$/i', '', $rel));
                $stems[$stem] = true;
            }
        }
    }
    return $stems;
}

function pruneOrphanedCacheFiles(string $songbookRoot, array $excludedDirs): array {
    $cacheRoot = $songbookRoot . '/Music';
    if (is_link($cacheRoot) || !is_dir($cacheRoot)) {
        return [];
    }
    $referencedStems = collectReferencedAudioStems($songbookRoot, $excludedDirs);
    $pruned = [];

    $iter = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($cacheRoot, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($iter as $fileInfo) {
        $abs = $fileInfo->getPathname();
        $rel = ltrim(str_replace('\\', '/', substr($abs, strlen($cacheRoot))), '/');
        if ($fileInfo->isFile()) {
            $ext = strtolower(pathinfo($rel, PATHINFO_EXTENSION));
            if ($ext !== 'mp3' && $ext !== 'flac') {
                continue;
            }
            $stem = strtolower(preg_replace('/\.(mp3|flac)$/i', '', $rel));
            if (!isset($referencedStems[$stem]) && @unlink($abs)) {
                $pruned[] = $rel;
            }
        } elseif ($fileInfo->isDir()) {
            $entries = @scandir($abs);
            if (is_array($entries) && count($entries) <= 2) {
                @rmdir($abs);
            }
        }
    }
    sort($pruned);
    return $pruned;
}

function listSongbookFiles(string $root, array $excludedDirs, array $allowedExts): array {
    $results = [];
    $iter = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::SELF_FIRST
    );
    foreach ($iter as $fileInfo) {
        $abs = $fileInfo->getPathname();
        $rel = ltrim(str_replace('\\', '/', substr($abs, strlen($root))), '/');
        if ($rel === '') {
            continue;
        }
        $parts = explode('/', $rel);
        $hasDot = false;
        foreach ($parts as $p) {
            if ($p !== '' && $p[0] === '.') {
                $hasDot = true;
                break;
            }
        }
        if ($hasDot || isExcludedSongbookPath($rel, $excludedDirs)) {
            continue;
        }
        if ($fileInfo->isDir()) {
            $results[] = [
                'path' => $rel,
                'is_dir' => true,
                'size' => 0,
                'mtime_ms' => (int)($fileInfo->getMTime() * 1000),
            ];
        } elseif ($fileInfo->isFile() && isAllowedTextFile($rel, $allowedExts)) {
            $results[] = [
                'path' => $rel,
                'is_dir' => false,
                'size' => $fileInfo->getSize(),
                'mtime_ms' => (int)($fileInfo->getMTime() * 1000),
                'sha256' => hash_file('sha256', $abs) ?: '',
            ];
        }
    }
    usort($results, fn($a, $b) => strcmp($a['path'], $b['path']));
    return $results;
}

$action = $_GET['action'] ?? 'list';

switch ($action) {
    case 'list': {
        $files = listSongbookFiles($SONGBOOK_ROOT, $EXCLUDED_DIRS, $ALLOWED_TEXT_EXTS);
        jsonResponse(['ok' => true, 'files' => $files]);
    }

    case 'get': {
        $rel = sanitizeRelativePath($_GET['path'] ?? '');
        if ($rel === null || isExcludedSongbookPath($rel, $EXCLUDED_DIRS) || !isAllowedTextFile($rel, $ALLOWED_TEXT_EXTS)) {
            errorResponse('Invalid or disallowed path', 400);
        }
        $full = $SONGBOOK_ROOT . '/' . $rel;
        if (!is_file($full)) {
            errorResponse('File not found', 404);
        }
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Length: ' . filesize($full));
        readfile($full);
        exit;
    }

    case 'put': {
        if (!in_array($_SERVER['REQUEST_METHOD'], ['PUT', 'POST'], true)) {
            errorResponse('Method not allowed', 405);
        }
        $rel = sanitizeRelativePath($_GET['path'] ?? '');
        if ($rel === null || isExcludedSongbookPath($rel, $EXCLUDED_DIRS) || !isAllowedTextFile($rel, $ALLOWED_TEXT_EXTS)) {
            errorResponse('Invalid or disallowed path', 400);
        }
        $full = $SONGBOOK_ROOT . '/' . $rel;
        $dir = dirname($full);
        if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
            errorResponse('Failed to create parent directory', 500);
        }
        $body = file_get_contents('php://input');
        if ($body === false) {
            errorResponse('Failed to read request body', 400);
        }
        $tmp = $full . '.tmp.' . bin2hex(random_bytes(4));
        if (file_put_contents($tmp, $body) === false || !rename($tmp, $full)) {
            @unlink($tmp);
            errorResponse('Failed to write file', 500);
        }
        clearstatcache(true, $full);
        jsonResponse([
            'ok' => true,
            'path' => $rel,
            'size' => filesize($full),
            'mtime_ms' => (int)(filemtime($full) * 1000),
            'sha256' => hash_file('sha256', $full) ?: '',
        ]);
    }

    case 'mkdir': {
        if (!in_array($_SERVER['REQUEST_METHOD'], ['POST', 'PUT'], true)) {
            errorResponse('Method not allowed', 405);
        }
        $rel = sanitizeRelativePath($_GET['path'] ?? '');
        if ($rel === null || isExcludedSongbookPath($rel, $EXCLUDED_DIRS)) {
            errorResponse('Invalid directory path', 400);
        }
        $full = $SONGBOOK_ROOT . '/' . $rel;
        if (!is_dir($full) && !mkdir($full, 0775, true)) {
            errorResponse('Failed to create directory', 500);
        }
        jsonResponse(['ok' => true, 'path' => $rel]);
    }

    case 'delete': {
        if (!in_array($_SERVER['REQUEST_METHOD'], ['DELETE', 'POST'], true)) {
            errorResponse('Method not allowed', 405);
        }
        $rel = sanitizeRelativePath($_GET['path'] ?? '');
        if ($rel === null || isExcludedSongbookPath($rel, $EXCLUDED_DIRS) || !isAllowedTextFile($rel, $ALLOWED_TEXT_EXTS)) {
            errorResponse('Invalid or disallowed path', 400);
        }
        $full = $SONGBOOK_ROOT . '/' . $rel;
        if (!is_file($full)) {
            errorResponse('File not found', 404);
        }
        if (!unlink($full)) {
            errorResponse('Failed to delete file', 500);
        }
        jsonResponse(['ok' => true, 'path' => $rel]);
    }

    case 'audio_list': {
        if (!$HAS_LOCAL_MUSIC_LIBRARY) {
            pruneOrphanedCacheFiles($SONGBOOK_ROOT, $EXCLUDED_DIRS);
        }
        $files = listSongbookFiles($SONGBOOK_ROOT, $EXCLUDED_DIRS, ['pro']);
        $seen = [];
        $tracks = [];
        foreach ($files as $entry) {
            if ($entry['is_dir']) {
                continue;
            }
            $content = @file_get_contents($SONGBOOK_ROOT . '/' . $entry['path']);
            if ($content === false) {
                continue;
            }
            if (preg_match('/\{musicpath:\s*([^}]+)\}/i', $content, $m)) {
                $rawMp = trim($m[1]);
                $resolved = resolveAudioPath($MUSIC_ROOT, $rawMp);
                if ($resolved !== null && !isset($seen[$resolved])) {
                    $seen[$resolved] = true;
                    $full = $MUSIC_ROOT . '/' . $resolved;
                    $tracks[] = [
                        'musicpath' => $rawMp,
                        'rel_path' => $resolved,
                        'size' => filesize($full),
                        'mtime_ms' => (int)(filemtime($full) * 1000),
                    ];
                }
            }
        }
        usort($tracks, fn($a, $b) => strcmp($a['rel_path'], $b['rel_path']));
        jsonResponse(['ok' => true, 'tracks' => $tracks]);
    }

    case 'audio_meta': {
        $rawPath = $_GET['path'] ?? '';
        $resolved = $HAS_LOCAL_MUSIC_LIBRARY
            ? resolveAudioPath($MUSIC_ROOT, $rawPath)
            : ensureUpstreamCachedAudio($MUSIC_ROOT, $UPSTREAM_SYNC_URL, $rawPath);
        if ($resolved === null) {
            errorResponse('Audio track not found', 404);
        }
        $full = $MUSIC_ROOT . '/' . $resolved;
        jsonResponse([
            'ok' => true,
            'rel_path' => $resolved,
            'size' => filesize($full),
            'mtime_ms' => (int)(filemtime($full) * 1000),
            'md5' => md5_file($full) ?: '',
        ]);
    }

    case 'audio_get': {
        $rawPath = $_GET['path'] ?? '';
        $resolved = $HAS_LOCAL_MUSIC_LIBRARY
            ? resolveAudioPath($MUSIC_ROOT, $rawPath)
            : ensureUpstreamCachedAudio($MUSIC_ROOT, $UPSTREAM_SYNC_URL, $rawPath);
        if ($resolved === null) {
            errorResponse('Audio track not found', 404);
        }
        $full = $MUSIC_ROOT . '/' . $resolved;
        $ext = strtolower(pathinfo($resolved, PATHINFO_EXTENSION));
        header('X-Resolved-Rel-Path: ' . $resolved);
        header('X-Content-MD5: ' . (md5_file($full) ?: ''));
        header('Content-Type: ' . ($ext === 'flac' ? 'audio/flac' : 'audio/mpeg'));
        header('Content-Length: ' . filesize($full));
        readfile($full);
        exit;
    }

    case 'prune_cache': {
        $pruned = pruneOrphanedCacheFiles($SONGBOOK_ROOT, $EXCLUDED_DIRS);
        jsonResponse(['ok' => true, 'count' => count($pruned), 'pruned' => $pruned]);
    }

    default:
        errorResponse('Unknown action', 400);
}
