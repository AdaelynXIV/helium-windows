#!/usr/bin/env python3
# Copyright 2026 The Helium Authors
# You can use, redistribute, and/or modify this source code under
# the terms of the GPL-3.0 license that can be found in the LICENSE file.
"""Signs the mini installer for WinSparkle and writes the update feed.

Helium with Firefox Support updates from its own GitHub releases. The browser
downloads appcast.xml from the latest release, then the mini installer it
points to, and installs it only if its EdDSA signature verifies against the
public key compiled into the build (WINSPARKLE_ED_KEY).

usage: make_appcast.py VERSION MINI_INSTALLER RELEASE_URL OUTPUT
The private key is read, base64-encoded, from WINSPARKLE_PRIVATE_KEY.
"""

import base64
import email.utils
import os
import sys
from pathlib import Path
from xml.sax.saxutils import quoteattr, escape

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def main():
    version, installer, release_url, output = sys.argv[1:5]
    # What the update prompt shows; the updater compares `version`.
    display_version = sys.argv[5] if len(sys.argv) > 5 else version
    installer = Path(installer)

    key = os.environ.get('WINSPARKLE_PRIVATE_KEY', '').strip()
    if not key:
        sys.exit('WINSPARKLE_PRIVATE_KEY is not set')
    private_key = Ed25519PrivateKey.from_private_bytes(base64.b64decode(key))

    # Refuse to publish an update that installed copies would reject.
    from cryptography.hazmat.primitives import serialization
    public_key = base64.b64encode(private_key.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw)).decode()
    key_file = Path(__file__).resolve().parents[2] / 'firefox' / 'update_public_key.txt'
    expected = key_file.read_text(encoding='utf-8').strip()
    if public_key != expected:
        sys.exit('WINSPARKLE_PRIVATE_KEY does not match firefox/update_public_key.txt')

    payload = installer.read_bytes()
    signature = base64.b64encode(private_key.sign(payload)).decode()
    url = f'{release_url.rstrip("/")}/{installer.name}'

    feed = f'''<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Helium with Firefox Support</title>
    <item>
      <title>Helium with Firefox Support {escape(display_version)}</title>
      <pubDate>{email.utils.formatdate(usegmt=True)}</pubDate>
      <sparkle:version>{escape(version)}</sparkle:version>
      <sparkle:shortVersionString>{escape(display_version)}</sparkle:shortVersionString>
      <enclosure url={quoteattr(url)}
                 sparkle:version={quoteattr(version)}
                 sparkle:os="windows-x64"
                 length="{len(payload)}"
                 type="application/octet-stream"
                 sparkle:edSignature={quoteattr(signature)} />
    </item>
  </channel>
</rss>
'''
    Path(output).write_text(feed, encoding='utf-8')
    print(f'Wrote {output} for {installer.name} ({len(payload)} bytes)')


if __name__ == '__main__':
    main()
