# Copyright 2026 The Helium Authors
# You can use, redistribute, and/or modify this source code under
# the terms of the GPL-3.0 license that can be found in the LICENSE file.
"""The versions of Helium with Firefox Support.

The fork's own version, in firefox/version.txt, is what releases and the
update prompt show: the minor part is bumped for the fork's own changes, and
the patch part when only upstream Helium changed (done by the "Follow
upstream Helium" workflow).

The build version, which Windows and the updater compare, is Helium for Windows' version with the last part multiplied by 100 and
firefox/revision.txt added, so that Firefox-only changes can be released as a
newer version without waiting for an upstream release: 0.23.1.1 with
revision 3 becomes 0.23.1.103. Bump firefox/revision.txt for such releases;
it can start again from 1 whenever upstream's version changes.
"""

import sys
from pathlib import Path

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from scripts import HELIUM_REPO, ROOT_DIR  # pylint: disable=import-error
else:
    from . import HELIUM_REPO, ROOT_DIR

import helium_version  # pylint: disable=wrong-import-position


def get_fork_version():
    """Returns the fork's own version, like 1.2.0."""
    return (ROOT_DIR / 'firefox' / 'version.txt').read_text().strip()


def get_version_parts():
    """Returns Helium's version parts, with the fork's revision added."""
    parts = helium_version.get_version_parts(HELIUM_REPO, ROOT_DIR)
    fork_revision = int((ROOT_DIR / 'firefox' / 'revision.txt').read_text().strip())
    parts['HELIUM_PLATFORM'] = str(int(parts['HELIUM_PLATFORM']) * 100 + fork_revision)
    return parts


if __name__ == '__main__':
    if sys.argv[1:] == ['--fork']:
        print(get_fork_version())
    elif sys.argv[1:] == ['--helium']:
        print('.'.join(helium_version.get_version_parts(HELIUM_REPO, ROOT_DIR).values()))
    else:
        print('.'.join(get_version_parts().values()))
