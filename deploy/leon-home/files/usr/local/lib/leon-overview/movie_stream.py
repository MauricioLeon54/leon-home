"""Play movies a phone cannot open (MKV and similar): repackage them as HLS with ffmpeg.

The picture is copied, never re-encoded, so a Raspberry Pi keeps up; only sound formats a phone
cannot play become AAC. Playback starts after the first segments, while the rest is still written.
Copies live in CACHE, and the oldest are removed first.
"""

import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import threading
import time

CACHE = pathlib.Path('/var/cache/leon-overview/movies')
NAME = re.compile(r'[0-9a-f]{24}')
FILE = re.compile(r'[a-z0-9_]{1,24}\.(?:m3u8|m4s|mp4)')
MAX_RUNNING = 2
MAX_KEPT = 3
MAX_AUDIO = 4
FREE_RESERVE_BYTES = 10 * 2**30
START_WAIT_SECONDS = 5  # the phone asks again; it gives up on one request after 8 s
VIDEO_CODECS = frozenset({'h264', 'hevc'})
HDR_TRANSFERS = frozenset({'smpte2084', 'arib-std-b67'})
START_BUFFER_SECONDS = 12  # Apple's player stalls when it starts at the last segment written
COPIED_AUDIO = frozenset({'aac', 'ac3', 'eac3'})
LANGUAGE = re.compile(r'[a-z]{2,3}')
LANGUAGE_NAMES = {
    'spa': 'Español',
    'es': 'Español',
    'eng': 'English',
    'en': 'English',
    'fra': 'Français',
    'fre': 'Français',
    'deu': 'Deutsch',
    'ger': 'Deutsch',
    'ita': 'Italiano',
    'por': 'Português',
    'jpn': '日本語',
    'kor': '한국어',
}

_lock = threading.Lock()
_running = {}  # job name -> ffmpeg process
_used = {}  # job name -> monotonic time of its last request


def available():
    return shutil.which('ffmpeg') is not None and shutil.which('ffprobe') is not None


def job_name(path):
    info = os.stat(path)
    return hashlib.sha256(f'{path}\0{info.st_size}\0{info.st_mtime_ns}'.encode()).hexdigest()[:24]


def probe(path):
    """(video codec, is HDR, [(audio codec, language)], seconds), or None when unreadable."""
    try:
        result = subprocess.run(
            [  # noqa: S607 -- found on the service's fixed PATH, like available()
                'ffprobe',
                '-v',
                'error',
                '-show_entries',
                'format=duration:stream=codec_type,codec_name,color_transfer:stream_tags=language'
                ':stream_disposition=attached_pic',
                '-of',
                'json',
                '-protocol_whitelist',
                'file',
                f'file:{path}',
            ],
            capture_output=True,
            timeout=20,
            check=True,
        )
        answer = json.loads(result.stdout)
        streams, seconds = answer['streams'], float(answer['format']['duration'])
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        return None
    video = next(
        (
            stream
            for stream in streams
            if stream.get('codec_type') == 'video'
            and not stream.get('disposition', {}).get('attached_pic')
        ),
        {},
    )
    audio = [
        (stream.get('codec_name'), stream.get('tags', {}).get('language', ''))
        for stream in streams
        if stream.get('codec_type') == 'audio'
    ]
    is_hdr = video.get('color_transfer') in HDR_TRANSFERS
    return video.get('codec_name'), is_hdr, audio[:MAX_AUDIO], seconds


def command(path, folder, video, audio):
    """The ffmpeg call: one picture, and every sound track as its own choice in the player."""
    arguments = ['ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file']
    arguments += ['-i', f'file:{path}', '-map', '0:V:0']
    for index in range(len(audio)):
        arguments += ['-map', f'0:a:{index}']
    arguments += ['-c:v', 'copy']
    if video == 'hevc':
        arguments += ['-tag:v', 'hvc1']  # the only HEVC label Apple players accept
    for index, (codec, _) in enumerate(audio):
        if codec in COPIED_AUDIO:
            arguments += [f'-c:a:{index}', 'copy']
        else:
            arguments += [f'-c:a:{index}', 'aac', f'-b:a:{index}', '192k', f'-ac:a:{index}', '2']
    if len(audio) > 1:
        variants = ['v:0,agroup:sound']
        for index, (_, language) in enumerate(audio):
            tag = f',language:{language}' if LANGUAGE.fullmatch(language) else ''
            variants.append(f'a:{index},agroup:sound{tag},default:{"yes" if index == 0 else "no"}')
    else:
        variants = ['v:0,a:0' if audio else 'v:0']
    arguments += [
        '-f',
        'hls',
        '-hls_time',
        '6',
        '-hls_playlist_type',
        'event',
        '-hls_segment_type',
        'fmp4',
        '-hls_flags',
        'temp_file',
        '-hls_fmp4_init_filename',
        # ffmpeg fills in %v only when there is more than one variant.
        'init_%v.mp4' if len(variants) > 1 else 'init_0.mp4',
        '-hls_segment_filename',
        str(folder / 's%v_%05d.m4s'),
        '-var_stream_map',
        ' '.join(variants),
        str(folder / 'v%v.m3u8'),
    ]
    return arguments


def master(audio, bits_per_second):
    """The list the player opens: the picture and each sound track by its language.

    ffmpeg can write one too, but only once, when the first track is ready. On a Raspberry Pi that
    was the sound, and the list then had no picture.
    """
    lines, seen = ['#EXTM3U', '#EXT-X-VERSION:7'], {}
    for index, (_, language) in enumerate(audio if len(audio) > 1 else []):
        language = language if LANGUAGE.fullmatch(language) else 'und'
        name = LANGUAGE_NAMES.get(language, language.upper())
        seen[name] = seen.get(name, 0) + 1  # players require a different name for each track
        label = name if seen[name] == 1 else f'{name} {seen[name]}'
        lines.append(
            f'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="{label}",LANGUAGE="{language}",'
            f'DEFAULT={"YES" if index == 0 else "NO"},AUTOSELECT=YES,URI="v{index + 1}.m3u8"'
        )
    group = ',AUDIO="sound"' if len(audio) > 1 else ''
    return '\n'.join(
        [*lines, f'#EXT-X-STREAM-INF:BANDWIDTH={bits_per_second}{group}', 'v0.m3u8', '']
    )


def _stop(job):
    process = _running.pop(job, None)
    if process is None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    shutil.rmtree(CACHE / job, ignore_errors=True)


def _finish(job, process):
    """Runs in its own thread: marks a complete copy, or removes a failed one."""
    succeeded = process.wait() == 0
    with _lock:
        if _running.get(job) is not process:
            return  # stopped on purpose; _stop removed the folder
        del _running[job]
        if succeeded:
            (CACHE / job / 'done').touch()
        else:
            shutil.rmtree(CACHE / job, ignore_errors=True)


def _make_room(needed):
    """Remove leftovers of an interrupted run and the oldest copies; False when the disk stays full."""
    kept = []
    for folder in CACHE.iterdir():
        if folder.name in _running or not NAME.fullmatch(folder.name):
            continue
        try:
            kept.append(((folder / 'done').stat().st_mtime, folder))
        except FileNotFoundError:
            shutil.rmtree(folder, ignore_errors=True)
    kept.sort(key=lambda item: item[0], reverse=True)
    while kept and (
        len(kept) >= MAX_KEPT or shutil.disk_usage(CACHE).free < needed + FREE_RESERVE_BYTES
    ):
        shutil.rmtree(kept.pop()[1], ignore_errors=True)
    return shutil.disk_usage(CACHE).free >= needed + FREE_RESERVE_BYTES


def _launch(path, job):
    """Start ffmpeg for one movie; returns an outcome other than 'ready' when it cannot."""
    streams = probe(path)
    if streams is None:
        return 'failed'
    video, is_hdr, audio, seconds = streams
    if is_hdr:
        # Apple refuses an HDR picture in a master list on a screen without HDR, and refuses it
        # everywhere when the list does not declare it. Opened by itself it plays on both, which
        # leaves room for one sound track only.
        audio = audio[:1]
    if video not in VIDEO_CODECS:
        return 'unsupported'
    while len(_running) >= MAX_RUNNING:
        _stop(min(_running, key=lambda name: _used.get(name, 0)))
    CACHE.mkdir(parents=True, exist_ok=True)
    if not _make_room(os.path.getsize(path)):
        return 'full'
    folder = CACHE / job
    folder.mkdir()
    (folder / 'seconds').write_text(f'{seconds:.0f}')
    bits_per_second = int(os.path.getsize(path) * 8 / max(seconds, 1))
    if not is_hdr:
        (folder / 'master.m3u8').write_text(master(audio, bits_per_second))
    process = subprocess.Popen(
        command(path, folder, video, audio),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    _running[job] = process
    threading.Thread(target=_finish, args=(job, process), daemon=True).start()
    return 'preparing'


def _is_playable(folder, start):
    """The player needs every playlist in the master, each written past the place it starts from."""
    try:
        names = set(re.findall(r'v\d+\.m3u8', (folder / 'master.m3u8').read_text()))
    except OSError:
        names = {'v0.m3u8'}  # an HDR movie has no master
    return all(_reaches(folder / name, start) for name in names)


def _reaches(path, start):
    try:
        text = path.read_text()
    except OSError:
        return False
    written = sum(float(value) for value in re.findall(r'^#EXTINF:([0-9.]+)', text, re.MULTILINE))
    return written > start + START_BUFFER_SECONDS or '#EXT-X-ENDLIST' in text


def prepare(path, start=0):
    """'ready' with its address and length, 'preparing' (ask again), 'unsupported', 'full' or 'failed'."""
    try:
        job = job_name(path)
        with _lock:
            _used[job] = time.monotonic()
            folder = CACHE / job
            if (folder / 'done').is_file():
                os.utime(folder / 'done')
            elif job not in _running:
                outcome = _launch(path, job)
                if outcome != 'preparing':
                    return {'status': outcome}
    except OSError:
        return {'status': 'failed'}
    deadline = time.monotonic() + START_WAIT_SECONDS
    while time.monotonic() < deadline:
        if _is_playable(folder, start):
            entry = 'master.m3u8' if (folder / 'master.m3u8').is_file() else 'v0.m3u8'
            return {
                'status': 'ready',
                'url': f'/storage/movie-stream/{job}/{entry}',
                # A player only knows the part already written.
                'seconds': int((folder / 'seconds').read_text()),
            }
        if not folder.is_dir():
            return {'status': 'failed'}
        time.sleep(0.2)
    return {'status': 'preparing'}


def stream_file(job, name):
    """The path of one playlist or segment of a prepared movie, or None."""
    if not NAME.fullmatch(job) or not FILE.fullmatch(name):
        return None
    path = CACHE / job / name
    if not path.is_file():
        return None
    _used[job] = time.monotonic()
    return path


def playlist(path):
    """A playlist that starts at the beginning even while it grows."""
    text = path.read_text()
    return text.replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0\n', 1).encode()


TIMES = re.compile(r'(\d{1,2}:\d{2}:\d{2}),(\d{3})')


def subtitles(path):
    """An .srt file as WebVTT; older files are often Windows-1252 instead of UTF-8."""
    with open(path, 'rb') as handle:
        raw = handle.read(2_000_000)
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('cp1252', errors='replace')
    return ('WEBVTT\n\n' + TIMES.sub(r'\1.\2', text.replace('\r\n', '\n'))).encode()
