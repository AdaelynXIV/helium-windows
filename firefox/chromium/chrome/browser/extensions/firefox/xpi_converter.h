// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_CONVERTER_H_
#define CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_CONVERTER_H_

#include <string>
#include <string_view>
#include <vector>

#include "base/types/expected.h"
#include "base/values.h"

namespace base {
class FilePath;
}

// Turns an extracted Firefox add-on (.xpi) into a Chromium extension.
//
// Firefox and Chromium both implement the WebExtensions API, so most add-ons
// only need their manifest translated and a `browser.*` namespace provided.
// The namespace comes from Mozilla's webextension-polyfill, which is copied
// into the add-on and loaded before any of its own scripts.
namespace helium::firefox {

// Files that the converter adds to the add-on. Chromium reserves names that
// start with an underscore, so these must not.
inline constexpr char kPolyfillFileName[] = "helium_browser_polyfill.js";
inline constexpr char kBackgroundWorkerFileName[] =
    "helium_background_worker.js";
inline constexpr char kBackgroundPageFileName[] = "helium_background.html";

struct ManifestConversion {
  ManifestConversion();
  ManifestConversion(ManifestConversion&&);
  ManifestConversion& operator=(ManifestConversion&&);
  ~ManifestConversion();

  // The add-on's Gecko ID, or an ID derived from its name if it has none. Used
  // to keep the Chromium extension ID stable across updates.
  std::string addon_id;

  // Manifest V2: background scripts that must be loaded from a generated
  // background page because they are ES modules.
  std::vector<std::string> background_page_scripts;

  // Manifest V3: Chromium has no background pages, so the add-on's background
  // scripts are loaded from a generated service worker at `worker_path`.
  std::string worker_path;
  std::vector<std::string> worker_scripts;
  // Manifest V3: a background page whose scripts go into the service worker.
  std::string worker_scripts_from_page;

  // Whether generated background scripts are ES modules.
  bool background_is_module = false;

  // Things that won't work the same as in Firefox, for logging.
  std::vector<std::string> warnings;
};

// Rewrites a Firefox manifest in place so that Chromium accepts it. Doesn't
// touch the file system; the returned struct says what files still need to be
// generated. Returns a user-facing message if the add-on can't be converted.
base::expected<ManifestConversion, std::string> ConvertManifest(
    base::DictValue& manifest);

// Converts the add-on extracted into `dir` in place: rewrites manifest.json,
// adds the polyfill, injects it into every HTML page and generates background
// pages and workers. `polyfill` is the script that provides `browser.*`.
// Blocking. Returns a user-facing message if the add-on can't be converted.
base::expected<ManifestConversion, std::string> ConvertExtractedXpi(
    const base::FilePath& dir,
    std::string_view polyfill);

// Exposed for testing. ExtractScriptSources() returns src attributes as
// written, and sets `has_module` if any script is an ES module.
std::string InjectPolyfillIntoHtml(std::string html);
std::vector<std::string> ExtractScriptSources(std::string_view html,
                                              bool* has_module);
std::string SanitizeVersion(std::string_view version);

}  // namespace helium::firefox

#endif  // CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_CONVERTER_H_
