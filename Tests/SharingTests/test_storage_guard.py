import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'sharing/storage/guard.py'
spec = importlib.util.spec_from_file_location('guard', SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

OLD, NEW, OTHER = 'D046-310F', '6A05-C8DB', '1234-ABCD'
FSTAB = (
    '# comment\n'
    'PARTUUID=abc / ext4 defaults 0 1\n'
    f'UUID={OLD} /srv/leon-storage exfat rw,nofail,noexec,uid=992 0 0\n'
)
ENTRY = guard.fstab_entry(FSTAB)
GB = 2_000_000_000


def usb(*parts):
    return {
        'tran': 'usb',
        'children': [
            {'uuid': uuid, 'fstype': kind, 'size': size, 'path': f'/dev/sd{index}'}
            for index, (uuid, kind, size) in enumerate(parts)
        ],
    }


def facts(flags=0, mount=None, entry=ENTRY, devices=()):
    return {
        'flags': flags,
        'entry': entry,
        'mount': mount,
        'candidates': guard.candidates(list(devices)),
    }


RW, RO = {'readOnly': False}, {'readOnly': True}


class FstabTests(unittest.TestCase):
    def test_reads_the_storage_line_only(self):
        self.assertEqual(ENTRY, (2, OLD, 'exfat', ['rw', 'nofail', 'noexec', 'uid=992']))

    def test_ignores_commented_and_missing_lines(self):
        self.assertIsNone(guard.fstab_entry(f'#UUID={OLD} /srv/leon-storage exfat rw 0 0\n'))


class CandidateTests(unittest.TestCase):
    def test_skips_small_reserved_and_non_usb_partitions(self):
        devices = [
            usb((OLD, 'exfat', GB), ('', None, 16_000_000), ('5555-AAAA', 'vfat', 16_000_000)),
            {'tran': 'sata', 'children': [{'uuid': OTHER, 'fstype': 'ext4', 'size': GB}]},
        ]
        self.assertEqual([item['uuid'] for item in guard.candidates(devices)], [OLD])

    def test_whole_disk_file_system_and_ntfs3_name(self):
        disk = {'tran': 'usb', 'uuid': NEW, 'fstype': 'ntfs3', 'size': GB, 'path': '/dev/sda'}
        self.assertEqual(
            guard.candidates([disk]), [{'uuid': NEW, 'format': 'ntfs', 'path': '/dev/sda'}]
        )


class DiskTests(unittest.TestCase):
    def step(self, current, state=None, now=1000):
        return guard.decide(state or guard.initial_state(), current, now)

    def test_mounted_drive_is_quiet(self):
        state, actions = self.step(facts(mount=RW, devices=[usb((OLD, 'exfat', GB))]))
        self.assertEqual((state['issue'], actions), (None, []))

    def test_missing_drive(self):
        state, actions = self.step(facts())
        self.assertEqual((state['issue'], state['since'], actions), ('diskMissing', 1000, []))

    def test_adopts_one_new_drive_of_the_same_format(self):
        state, actions = self.step(facts(devices=[usb((NEW, 'exfat', GB))]))
        self.assertEqual(actions, [('adopt', NEW, 'exfat', '/dev/sd0')])
        self.assertIsNone(state['issue'])

    def test_never_guesses_between_drives(self):
        state, actions = self.step(
            facts(devices=[usb((NEW, 'exfat', GB)), usb((OTHER, 'exfat', GB))])
        )
        self.assertEqual((state['issue'], actions), ('diskSeveral', []))

    def test_other_format_is_left_alone(self):
        state, actions = self.step(facts(devices=[usb((NEW, 'ntfs', GB))]))
        self.assertEqual((state['issue'], actions), ('diskUnsupported', []))

    def test_failed_drive_is_not_retried_until_replugged(self):
        state = {**guard.initial_state(), 'failedUuids': [NEW]}
        state, actions = self.step(facts(devices=[usb((NEW, 'exfat', GB))]), state)
        self.assertEqual((state['issue'], actions), ('diskCheckFailed', []))
        state, _ = self.step(facts(), state)
        self.assertEqual(state['failedUuids'], [])

    def test_known_drive_gets_one_mount_attempt_per_grace_period(self):
        known = facts(devices=[usb((OLD, 'exfat', GB))])
        state, actions = self.step(known, now=1000)
        self.assertEqual(actions, [])
        state, actions = self.step(known, state, now=1000 + guard.MOUNT_GRACE_S)
        self.assertEqual(actions, [('mount',)])
        state, actions = self.step(known, state, now=1005 + guard.MOUNT_GRACE_S)
        self.assertEqual(actions, [])

    def test_adopted_notice_fades_after_a_day(self):
        state = {**guard.initial_state(), 'adoptedAt': 1000}
        mounted = facts(mount=RW, devices=[usb((NEW, 'exfat', GB))])
        self.assertEqual(self.step(mounted, state, now=2000)[0]['issue'], 'diskAdopted')
        self.assertIsNone(self.step(mounted, state, now=1000 + guard.ADOPTED_SHOW_S)[0]['issue'])

    def test_storage_without_uuid_entry_is_ignored(self):
        state, actions = self.step(facts(entry=None))
        self.assertEqual((state['issue'], actions), (None, []))


class PowerTests(unittest.TestCase):
    def test_low_voltage_protects_then_recovers_after_stable_power(self):
        drive = [usb((OLD, 'exfat', GB))]
        state, actions = guard.decide(
            guard.initial_state(), facts(flags=0x50005, mount=RW, devices=drive), 1000
        )
        self.assertEqual((state['issue'], actions), ('lowVoltage', [('protect',)]))
        state, actions = guard.decide(state, facts(flags=0x50005, mount=RO, devices=drive), 1005)
        self.assertEqual(actions, [])
        state, actions = guard.decide(state, facts(flags=0x50000, mount=RO, devices=drive), 1100)
        self.assertEqual((state['issue'], actions), ('recovering', []))
        state, actions = guard.decide(
            state, facts(flags=0x50000, mount=RO, devices=drive), 1005 + guard.RECOVER_S
        )
        self.assertEqual(
            (state['issue'], actions, state['protected']), (None, [('release',)], False)
        )

    def test_read_only_fstab_drive_is_never_made_writable(self):
        entry = (2, OLD, 'exfat', ['ro', 'nofail'])
        drive = [usb((OLD, 'exfat', GB))]
        state, _ = guard.decide(
            guard.initial_state(), facts(flags=1, mount=RO, entry=entry, devices=drive), 0
        )
        _, actions = guard.decide(
            state, facts(mount=RO, entry=entry, devices=drive), guard.RECOVER_S
        )
        self.assertEqual(actions, [])

    def test_unknown_flags_change_nothing(self):
        state, actions = guard.decide(guard.initial_state(), facts(flags=None, mount=RW), 0)
        self.assertEqual((state['issue'], actions), (None, []))

    def test_no_adoption_during_low_voltage(self):
        _, actions = guard.decide(
            guard.initial_state(), facts(flags=1, devices=[usb((NEW, 'exfat', GB))]), 0
        )
        self.assertEqual(actions, [])


class AlertTests(unittest.TestCase):
    def test_every_code_has_a_message(self):
        for code in (
            'lowVoltage',
            'recovering',
            'diskMissing',
            'diskSeveral',
            'diskUnsupported',
            'diskCheckFailed',
            'diskAdopted',
        ):
            self.assertTrue(guard.alert(None, code))

    def test_an_eject_from_the_panel_is_confirmed_calmly(self):
        self.assertEqual(guard.alert(None, 'diskMissing', ejected=True), guard.EJECTED)
        self.assertEqual(guard.alert(None, 'diskMissing'), guard.MESSAGES['diskMissing'])
        self.assertEqual(
            guard.alert(None, 'lowVoltage', ejected=True), guard.MESSAGES['lowVoltage']
        )

    def test_recent_successful_eject_only(self):

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'eject-result')
            original = guard.EJECT_RESULT
            guard.EJECT_RESULT = path
            try:
                self.assertFalse(guard.recently_ejected(0))
                with open(path, 'w') as handle:
                    json.dump({'status': 'ejected', 'message': ''}, handle)
                changed = os.stat(path).st_mtime
                self.assertTrue(guard.recently_ejected(changed + 5))
                self.assertFalse(guard.recently_ejected(changed + guard.EJECT_RECENT_S + 1))
                with open(path, 'w') as handle:
                    json.dump({'status': 'busy', 'message': ''}, handle)
                self.assertFalse(guard.recently_ejected(os.stat(path).st_mtime))
            finally:
                guard.EJECT_RESULT = original

    def test_resolved_once_and_quiet_when_unchanged(self):
        self.assertEqual(guard.alert('diskMissing', None), guard.RESOLVED)
        self.assertIsNone(guard.alert('diskAdopted', None))
        self.assertIsNone(guard.alert('lowVoltage', 'lowVoltage'))


if __name__ == '__main__':
    unittest.main()
