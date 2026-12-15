#!/usr/bin/env python3
# -*- coding: utf-8 -*-

# Copyright 2025 The Helium Authors
# You can use, redistribute, and/or modify this source code under
# the terms of the GPL-3.0 license that can be found in the LICENSE file.

# Copyright (c) 2019 The ungoogled-chromium Authors. All rights reserved.
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""
Helium build script for Windows
"""

import argparse
import filecmp
import os
import shutil
import time
from pathlib import Path

from scripts import DOWNLOAD_CACHE, OUT_DIR, SOURCE_TREE, gn, remoteexec, source
from scripts.toolchain import make_tmp_paths
from _common import USE_REGISTRY, ExtractorEnum

# CI jobs are stopped after 6 hours. Leave time to save the build tree.
_CI_STAGE_SECONDS = 5.5 * 60 * 60

# Sources of Firefox add-on support and its UI, compiled first in CI (ninja's
# ^ suffix builds the object files of a source).
EARLY_TARGETS = [
    '../../chrome/browser/extensions/firefox/xpi_converter.cc^',
    '../../chrome/browser/extensions/firefox/xpi_installer.cc^',
    '../../chrome/browser/download/chrome_download_manager_delegate.cc^',
    '../../chrome/browser/download/download_crx_util.cc^',
    '../../chrome/browser/extensions/api/developer_private/extension_info_generator.cc^',
    '../../chrome/browser/extensions/api/developer_private/developer_private_event_router.cc^',
    '../../chrome/browser/ui/views/extensions/extensions_menu_main_page_view.cc^',
    '../../chrome/browser/ui/views/extensions/extensions_menu_view.cc^',
    '../../chrome/browser/ui/toolbar/toolbar_actions_model.cc^',
    '../../chrome/browser/extensions/component_loader.cc^',
    '../../chrome/browser/extensions/component_extensions_allowlist/allowlist.cc^',
    '../../chrome/browser/extensions/chrome_component_extension_resource_manager.cc^',
    'components/foxium:foxium',
    '../../chrome/browser/ui/webui/extensions/extensions_ui.cc^',
    'chrome/browser/resources/extensions:build_ts',
    '../../chrome/browser/extensions/firefox/xpi_navigation_throttle.cc^',
    '../../chrome/browser/chrome_content_browser_client_navigation_throttles.cc^',
    '../../chrome/browser/ui/extensions/extensions_toolbar_view_model.cc^',
    '../../chrome/app/chrome_main_delegate.cc^',
    '../../components/helium_services/helium_services_helpers.cc^',
]


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--7z-path',
        dest='sevenz_path',
        default=USE_REGISTRY,
        help=('Command or path to 7-Zip\'s "7z" binary. If "_use_registry" is '
              'specified, determine the path from the registry. Default: %(default)s'))

    parser.add_argument(
        '--winrar-path',
        dest='winrar_path',
        default=USE_REGISTRY,
        help=('Command or path to WinRAR\'s "winrar.exe" binary. If "_use_registry" is '
              'specified, determine the path from the registry. Default: %(default)s'))

    parser.add_argument(
        '-j',
        type=int,
        dest='thread_count',
        help=('Number of CPU threads to use for compiling'))

    parser.add_argument(
        '--ci',
        type=int,
    )

    parser.add_argument(
        '--refresh-source',
        action='store_true',
        help=('The source tree is a cached, already built one: prepare a fresh '
              'tree and copy only the files that changed into it, so that only '
              'what changed is rebuilt'))

    parser.add_argument(
        '--arm',
        action='store_true'
    )

    sources = parser.add_mutually_exclusive_group()
    sources.add_argument(
        '--tarball', dest='tarball', action='store_true',
        help='Download prepared Chromium archives (default for x64)')
    sources.add_argument(
        '--clone', dest='tarball', action='store_false',
        help='Clone Chromium and prepare dependencies with gclient (default for ARM64)')
    parser.set_defaults(tarball=None)

    parser.add_argument(
        '--dev',
        action='store_true'
    )

    args = parser.parse_args()
    if args.tarball is None:
        args.tarball = not args.arm
    if args.tarball and args.arm:
        parser.error('the prepared Windows archive targets x64; use --clone for ARM64')

    return args


def prepare_source(args):
    SOURCE_TREE.mkdir(parents=True, exist_ok=True)
    DOWNLOAD_CACHE.mkdir(parents=True, exist_ok=True)
    make_tmp_paths()

    source.fetch(args.tarball, args.arm, {
        ExtractorEnum.SEVENZIP: args.sevenz_path,
        ExtractorEnum.WINRAR: args.winrar_path,
    })
    source.prune()

    if args.dev:
        # quilt doesn't place the files in helium-chromium/chromium.
        # Copy them: links need Developer Mode or an elevated shell.
        source.mount(symlink=False)
        print("Apply patches using quilt, then press Enter")
        input()
    else:
        source.apply_patches()

    # Remote Windows compiles use a separate Linux compiler on workers.
    # Apply its extraction patch before downloading, and substitute domains after.
    if remoteexec.enabled():
        remoteexec.fetch_linux_clang()

    if not args.dev:
        source.substitute()

    source.set_version()
    source.copy_resources()
    remoteexec.configure()


def _files(tree):
    """Yields the paths of the files in `tree`, relative to it, skipping
    build output and Python caches."""
    for root, dirs, files in os.walk(tree):
        rel = Path(root).relative_to(tree)
        if rel.parts[:1] == ('out',):
            dirs[:] = []
            continue
        dirs[:] = [d for d in dirs if d != '__pycache__']
        for name in files:
            # Symbolic links only occur in test data, and can't be read like
            # files on Windows.
            if not (Path(root) / name).is_symlink():
                yield rel / name


def refresh_source(args):
    """Brings a cached, already built source tree up to date.

    Preparing the source is deterministic, so a fresh tree is prepared next to
    the cached one and only files whose contents differ are copied over.
    Unchanged files keep their old timestamps, so the build only redoes what
    the changes affect.
    """
    cached = SOURCE_TREE.with_name('src_cached')
    if cached.exists():
        shutil.rmtree(cached)
    SOURCE_TREE.rename(cached)

    prepare_source(args)

    changed = 0
    for rel in _files(SOURCE_TREE):
        fresh_file = SOURCE_TREE / rel
        cached_file = cached / rel
        if cached_file.is_file() and filecmp.cmp(fresh_file, cached_file,
                                                 shallow=False):
            continue
        if cached_file.is_dir():
            shutil.rmtree(cached_file)
        elif cached_file.exists() or cached_file.is_symlink():
            cached_file.unlink()
        cached_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(fresh_file, cached_file)
        changed += 1

    removed = 0
    for rel in list(_files(cached)):
        # The PGO profile is downloaded later, by gn.write_args(), which keeps
        # the cached copy (and its timestamp) if it is unchanged.
        if rel == gn.PGO_PROFILE:
            continue
        if not (SOURCE_TREE / rel).exists():
            (cached / rel).unlink()
            removed += 1

    print(f"Refreshed cached source tree: {changed} files changed, "
          f"{removed} removed", flush=True)
    shutil.rmtree(SOURCE_TREE)
    cached.rename(SOURCE_TREE)


def main():
    """CLI Entrypoint"""
    args = parse_args()

    # In CI, later stages resume from the previous stage's build tree, and the
    # first stage may start from an earlier run's build.
    if args.refresh_source and (SOURCE_TREE / 'BUILD.gn').exists():
        refresh_source(args)
    elif not args.ci or not (SOURCE_TREE / 'BUILD.gn').exists():
        prepare_source(args)

    if not args.ci or not OUT_DIR.exists() or args.refresh_source:
        gn.write_args(args.arm, args.dev)

    if not args.ci or not (OUT_DIR / 'build.ninja').exists():
        gn.gen()

    timeout = None
    if args.ci:
        timeout = int(_CI_STAGE_SECONDS - (int(time.time()) - args.ci))
        print(f"{timeout} seconds left for build")

    if args.ci:
        started = time.time()
        gn.autoninja(EARLY_TARGETS, args.thread_count, timeout, keep_going=True)
        timeout -= int(time.time() - started)

    gn.autoninja(gn.RELEASE_TARGETS, args.thread_count, timeout)


if __name__ == '__main__':
    main()
