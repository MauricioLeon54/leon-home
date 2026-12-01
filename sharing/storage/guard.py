#!/usr/bin/env python3
"""Keep the household USB drive plug & play and protected (leon-storage-guard.service, root).

Every few seconds it reads the power flags, the USB partitions, /etc/fstab and the mount, then:
- Power: while the supply is under-voltage it stops the movie library, flushes and remounts the
  drive read-only; after RECOVER_S of stable power it remounts read-write and resumes. A dip
  can make a USB drive reset in the middle of a write; read-only cannot corrupt it.
- Plug & play: when the configured drive is absent and exactly one other USB data partition of
  the same format is present, it checks that partition read-only (fsck -n), points the
  /srv/leon-storage fstab entry at it (backup in /var/backups) and mounts it. It never guesses
  between several drives, never changes a format and never writes to a drive that failed.
- It writes /run/leon-storage/guard.json for the panel and sends one ntfy alert per change.

`decide` is pure; `main` gathers facts and runs the actions it returns.
"""

import json
import os
import re
import subprocess
import sys
import time

MOUNT = '/srv/leon-storage'
UNIT = 'srv-leon\\x2dstorage.mount'
FSTAB = '/etc/fstab'
STATUS = '/run/leon-storage/guard.json'
BACKUPS = '/var/backups'
LIBRARY_UNITS = ('leon-storage-library.path', 'leon-storage-library.service')
NOTIFY = '/usr/local/bin/leon-notify'
INTERVAL_S = 5
RECOVER_S = 600  # stable power before the drive is writable again
MOUNT_GRACE_S = 60  # systemd mounts a known drive itself; act only if it has not
ADOPTED_SHOW_S = 86400
MIN_DATA_BYTES = 1_000_000_000  # skips the 16 MB Windows reserved partition and similar
UNDER_VOLTAGE_NOW = 0x1
# Formats whose fstab options are interchangeable; ntfs3 is the kernel's name for ntfs.
FORMAT = {'exfat': 'exfat', 'ntfs': 'ntfs', 'ntfs3': 'ntfs', 'ext4': 'ext4', 'vfat': 'vfat'}
CHECK = {
    'exfat': ['/usr/sbin/fsck.exfat', '-n'],
    'ext4': ['/usr/sbin/e2fsck', '-n'],
    'vfat': ['/usr/sbin/fsck.vfat', '-n'],
    'ntfs': ['/usr/bin/ntfsfix', '--no-action'],
}
UUID = re.compile(r'[A-Za-z0-9-]{4,64}')
MESSAGES = {
    'lowVoltage': 'Bajo voltaje: el disco pasó a solo lectura para protegerlo. Usa el cargador oficial (5.1 V, 3 A) o un hub USB con corriente.',
    'recovering': 'El voltaje volvió. El disco vuelve a la normalidad en 10 minutos si se mantiene estable.',
    'diskMissing': 'El disco de películas no está conectado. Al conectarlo se usa solo.',
    'diskSeveral': 'Hay varios discos USB conectados. Deja solo el de películas.',
    'diskUnsupported': 'Se conectó un disco con otro formato. No se cambió nada.',
    'diskCheckFailed': 'El disco nuevo no pasó la revisión. No se montó para no dañarlo.',
    'diskAdopted': 'Disco nuevo listo: las películas ya se ven en la TV y en Archivos.',
}
RESOLVED = 'Listo: el disco funciona normal otra vez.'
EJECTED = 'Disco expulsado. Ya puedes desconectarlo; al volver a conectarlo se usa solo.'
EJECT_RESULT = '/var/lib/leon-overview/eject-result'  # written by eject.sh for the panel
EJECT_RECENT_S = 600


def initial_state():
    return {
        'protected': False,
        'lowAt': None,
        'issue': None,
        'since': None,
        'adoptedAt': None,
        'failedUuids': [],
        'unmountedSince': None,
    }


def candidates(blockdevices):
    """USB data partitions (or whole-disk file systems) as [{uuid, format, path}]."""
    found = []
    for disk in blockdevices or []:
        if disk.get('tran') != 'usb':
            continue
        for part in disk.get('children') or [disk]:
            kind = FORMAT.get(part.get('fstype') or '')
            uuid = part.get('uuid') or ''
            if kind and UUID.fullmatch(uuid) and int(part.get('size') or 0) >= MIN_DATA_BYTES:
                found.append({'uuid': uuid, 'format': kind, 'path': part.get('path')})
    return found


def fstab_entry(text):
    """The /srv/leon-storage line as (index, uuid, format, options) or None."""
    for index, line in enumerate(text.splitlines()):
        fields = line.split()
        if len(fields) >= 4 and not fields[0].startswith('#') and fields[1] == MOUNT:
            uuid = fields[0][5:] if fields[0].startswith('UUID=') else None
            return index, uuid, FORMAT.get(fields[2]), fields[3].split(',')
    return None


def disk_issue(state, facts, now):
    """(issue code or None, action or None) for the drive. facts: entry, mount, candidates."""
    entry, mount = facts['entry'], facts['mount']
    if not entry or not entry[1]:
        return None, None  # storage is not set up with a UUID; nothing to keep
    if mount:
        recent = state['adoptedAt'] and now - state['adoptedAt'] < ADOPTED_SHOW_S
        return ('diskAdopted' if recent else None), None
    present = facts['candidates']
    if any(item['uuid'] == entry[1] for item in present):
        waited = now - (state['unmountedSince'] or now)
        if waited >= MOUNT_GRACE_S:
            state['unmountedSince'] = now  # one start attempt per grace period
            return None, ('mount',)
        return None, None
    if not present:
        return 'diskMissing', None
    if len(present) > 1:
        return 'diskSeveral', None
    new = present[0]
    if new['format'] != entry[2]:
        return 'diskUnsupported', None
    if new['uuid'] in state['failedUuids']:
        return 'diskCheckFailed', None
    return None, ('adopt', new['uuid'], new['format'], new['path'])


def decide(state, facts, now):
    """Pure step: (new state, actions). facts: flags (int|None), entry, mount (None or
    {'readOnly': bool}), candidates. Actions: protect, release, mount, adopt."""
    state = {**state}
    actions = []
    present = {item['uuid'] for item in facts['candidates']}
    state['failedUuids'] = [uuid for uuid in state['failedUuids'] if uuid in present]
    state['unmountedSince'] = None if facts['mount'] else (state['unmountedSince'] or now)
    flags = facts['flags']
    under = flags is not None and bool(flags & UNDER_VOLTAGE_NOW)
    if under:
        state['lowAt'] = now
        if facts['mount'] and not facts['mount']['readOnly']:
            actions.append(('protect',))
        state['protected'] = state['protected'] or bool(facts['mount'])
        issue = 'lowVoltage'
    elif state['protected'] and now - (state['lowAt'] or now) < RECOVER_S:
        issue = 'recovering'
    else:
        if state['protected']:
            state['protected'] = False
            writable = facts['entry'] and 'ro' not in facts['entry'][3]
            if facts['mount'] and facts['mount']['readOnly'] and writable:
                actions.append(('release',))
        issue, action = disk_issue(state, facts, now)
        if action:
            actions.append(action)
    if issue != state['issue']:
        state['issue'], state['since'] = issue, (now if issue else None)
    return state, actions


def alert(previous, current, ejected=False):
    """The push text for an issue change, or None. A drive the owner just ejected from the panel
    is missing on purpose: that gets a calm confirmation instead of the missing-drive warning."""
    if current == previous:
        return None
    if current == 'diskMissing' and ejected:
        return EJECTED
    if current:
        return MESSAGES[current]
    return RESOLVED if previous and previous != 'diskAdopted' else None


# ---- I/O ---------------------------------------------------------------------------------


def run(arguments, timeout=30):
    # Fixed system tools with fixed arguments; nothing comes from a request.
    return subprocess.run(arguments, capture_output=True, text=True, timeout=timeout, check=False)


def read_flags():
    try:
        out = run(['/usr/bin/vcgencmd', 'get_throttled'], timeout=5).stdout.strip()
        return int(out.split('=', 1)[1], 16) if out.startswith('throttled=0x') else None
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return None


def read_mount():
    try:
        with open('/proc/self/mountinfo', encoding='utf-8') as handle:
            for line in handle:
                fields = line.split()
                if len(fields) > 5 and fields[4] == MOUNT:
                    return {'readOnly': 'ro' in fields[5].split(',')}
    except OSError:
        pass
    return None


def read_facts():
    try:
        with open(FSTAB, encoding='utf-8') as handle:
            fstab = handle.read(65536)
    except OSError:
        fstab = ''
    try:
        tree = json.loads(
            run(
                ['/usr/bin/lsblk', '-J', '-b', '-o', 'NAME,PATH,UUID,FSTYPE,TRAN,SIZE'], timeout=10
            ).stdout
        ).get('blockdevices')
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError):
        tree = None
    return {
        'flags': read_flags(),
        'entry': fstab_entry(fstab),
        'mount': read_mount(),
        'candidates': candidates(tree),
        'fstab': fstab,
    }


def write_atomic(path, text, mode):
    temporary = f'{path}.leon-guard'
    with open(temporary, 'w', encoding='utf-8') as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary, mode)
    os.replace(temporary, path)


def adopt(facts, uuid, kind, path):
    """fsck -n, then point the fstab entry at the new UUID and mount it. False if it failed."""
    check = run([*CHECK[kind], path], timeout=600)
    if check.returncode != 0:
        print(f'check failed on {uuid}: exit {check.returncode}', flush=True)
        return False
    lines = facts['fstab'].splitlines()
    index, old = facts['entry'][0], facts['entry'][1]
    stamp = time.strftime('%Y%m%dT%H%M%S')
    write_atomic(f'{BACKUPS}/fstab.leon-guard-{stamp}', facts['fstab'], 0o644)
    lines[index] = lines[index].replace(f'UUID={old}', f'UUID={uuid}', 1)
    write_atomic(FSTAB, '\n'.join(lines) + '\n', 0o644)
    run(['/usr/bin/systemctl', 'daemon-reload'])
    run(['/usr/bin/systemctl', 'start', UNIT], timeout=60)
    print(f'adopted {uuid} in place of {old}', flush=True)
    return True


def execute(action, facts, state):
    kind = action[0]
    if kind == 'protect':
        run(['/usr/bin/systemctl', 'stop', '--no-block', *LIBRARY_UNITS])
        os.sync()
        result = run(['/usr/bin/mount', '-o', 'remount,ro', MOUNT])
        print(f'protect: remount ro exit {result.returncode}', flush=True)
    elif kind == 'release':
        result = run(['/usr/bin/mount', '-o', 'remount,rw', MOUNT])
        run(['/usr/bin/systemctl', 'start', LIBRARY_UNITS[0]])
        print(f'release: remount rw exit {result.returncode}', flush=True)
    elif kind == 'mount':
        run(['/usr/bin/systemctl', 'start', UNIT], timeout=60)
    elif kind == 'adopt':
        if adopt(facts, *action[1:]):
            state['adoptedAt'] = time.time()
        else:
            state['failedUuids'] = [*state['failedUuids'], action[1]]
            state['issue'], state['since'] = 'diskCheckFailed', time.time()
    return state


def write_status(state, now):
    issue = {'code': state['issue'], 'since': int(state['since'])} if state['issue'] else None
    os.makedirs(os.path.dirname(STATUS), mode=0o755, exist_ok=True)
    write_atomic(STATUS, json.dumps({'schemaVersion': 1, 'at': int(now), 'issue': issue}), 0o644)


def recently_ejected(now):
    """True when eject.sh reported a successful eject in the last EJECT_RECENT_S seconds."""
    try:
        with open(EJECT_RESULT, 'rb') as handle:
            changed = os.fstat(handle.fileno()).st_mtime
            status = json.loads(handle.read(4096)).get('status')
    except (OSError, ValueError, AttributeError):
        return False
    return status == 'ejected' and 0 <= now - changed <= EJECT_RECENT_S


def notify(text):
    if not os.access(NOTIFY, os.X_OK):
        return
    try:
        run([NOTIFY, '-p', 'high', '-t', 'LEÓN Home: disco', text], timeout=20)
    except (OSError, subprocess.SubprocessError) as error:
        print(f'alert not sent: {type(error).__name__}', flush=True)


def main():
    state = initial_state()
    while True:
        now = time.time()
        facts = read_facts()
        previous = state['issue']
        state, actions = decide(state, facts, now)
        for action in actions:
            state = execute(action, facts, state)
        write_status(state, now)
        text = alert(previous, state['issue'], recently_ejected(now))
        if text:
            print(f'issue {previous} -> {state["issue"]}', flush=True)
            notify(text)
        time.sleep(INTERVAL_S)


if __name__ == '__main__':
    sys.exit(main())
