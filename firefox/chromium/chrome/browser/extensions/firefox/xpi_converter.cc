// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "chrome/browser/extensions/firefox/xpi_converter.h"

#include <algorithm>
#include <optional>
#include <utility>

#include "base/files/file_enumerator.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/strings/escape.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"

namespace helium::firefox {

namespace {

// Permissions that only Firefox knows. Chromium would merely warn about them,
// but dropping them keeps the install prompt and the extensions page clean.
constexpr std::string_view kFirefoxOnlyPermissions[] = {
    "browserSettings",
    "captivePortal",
    "contextualIdentities",
    "dns",
    "find",
    "geckoProfiler",
    "menus.overrideContext",
    "mozillaAddons",
    "networkStatus",
    "normandyAddonStudy",
    "pkcs11",
    "telemetry",
    "theme",
    "trialML",
    "urlbar",
    "webRequestFilterResponse",
    "webRequestFilterResponse.serviceWorkerScript",
};

// Top-level keys that only mean something to Firefox, or that would conflict
// with the key and update URL Helium uses when packing the add-on.
constexpr std::string_view kDroppedManifestKeys[] = {
    "applications", "browser_specific_settings",
    "developer",    "key",
    "protocol_handlers", "update_url",
    "user_scripts",
};

// Firefox-only keys of browser_action, page_action and action.
constexpr std::string_view kDroppedActionKeys[] = {
    "browser_style", "default_area", "hide_matches",
    "pinned",        "show_matches", "theme_icons",
};

constexpr char kWriteError[] =
    "Helium couldn't write the converted add-on to disk.";

bool IsSvgPath(std::string_view path) {
  return base::EndsWith(path, ".svg", base::CompareCase::INSENSITIVE_ASCII);
}

// Chromium can't decode SVG icons, which Firefox allows.
void DropSvgIcons(base::DictValue& icons) {
  icons.EraseIf([](const auto& entry) {
    return entry.second.is_string() && IsSvgPath(entry.second.GetString());
  });
}

// Firefox resolves paths with a leading slash against the add-on root. Strip
// it so that the path means the same thing in every Chromium manifest key.
std::string NormalizePath(std::string_view path) {
  while (base::StartsWith(path, "/")) {
    path.remove_prefix(1);
  }
  while (base::StartsWith(path, "./")) {
    path.remove_prefix(2);
  }
  return std::string(path);
}

// Returns `relative` resolved against `root`, or nullopt if it would escape.
std::optional<base::FilePath> ResolveInside(const base::FilePath& root,
                                            std::string_view relative) {
  const std::string normalized = NormalizePath(relative);
  if (normalized.empty()) {
    return std::nullopt;
  }
  const base::FilePath path = base::FilePath::FromUTF8Unsafe(normalized);
  if (path.IsAbsolute() || path.ReferencesParent()) {
    return std::nullopt;
  }
  return root.Append(path);
}

std::vector<std::string> NormalizedStrings(const base::ListValue& list) {
  std::vector<std::string> result;
  for (const base::Value& value : list) {
    if (value.is_string() && !value.GetString().empty()) {
      result.push_back(NormalizePath(value.GetString()));
    }
  }
  return result;
}

base::ListValue ToList(const std::vector<std::string>& strings) {
  base::ListValue list;
  for (const std::string& string : strings) {
    list.Append(string);
  }
  return list;
}

void NormalizePathList(base::DictValue& dict, std::string_view key) {
  if (base::ListValue* list = dict.FindList(key)) {
    *list = ToList(NormalizedStrings(*list));
  }
}

void NormalizePathString(base::DictValue& dict, std::string_view key) {
  if (std::string* path = dict.FindString(key)) {
    *path = NormalizePath(*path);
  }
}

// Quotes `string` as a JavaScript string literal.
std::string QuoteForScript(std::string_view string) {
  return base::WriteJson(base::Value(string)).value_or("\"\"");
}

std::string GetAddonId(const base::DictValue& manifest) {
  for (const char* key : {"browser_specific_settings", "applications"}) {
    const std::string* id =
        manifest.FindStringByDottedPath(base::StrCat({key, ".gecko.id"}));
    if (id && !id->empty()) {
      return *id;
    }
  }

  // Add-ons signed by Mozilla without an explicit ID only carry it in their
  // signature. Fall back to something that stays the same across updates.
  std::string fallback = "helium-unnamed-addon";
  for (const char* key : {"name", "author", "homepage_url"}) {
    if (const std::string* value = manifest.FindString(key)) {
      base::StrAppend(&fallback, {"|", *value});
    }
  }
  return fallback;
}

void ConvertAction(base::DictValue& action) {
  for (std::string_view key : kDroppedActionKeys) {
    action.Remove(key);
  }

  if (base::DictValue* icons = action.FindDict("default_icon")) {
    DropSvgIcons(*icons);
    if (icons->empty()) {
      action.Remove("default_icon");
    }
  } else if (const std::string* icon = action.FindString("default_icon");
             icon && IsSvgPath(*icon)) {
    action.Remove("default_icon");
  }

  NormalizePathString(action, "default_icon");
  NormalizePathString(action, "default_popup");
}

void ConvertPermissions(base::DictValue& manifest,
                        std::string_view key,
                        int manifest_version,
                        std::vector<std::string>& warnings) {
  base::ListValue* permissions = manifest.FindList(key);
  if (!permissions) {
    return;
  }

  base::ListValue converted;
  for (const base::Value& permission : *permissions) {
    if (!permission.is_string()) {
      converted.Append(permission.Clone());
      continue;
    }

    std::string name = permission.GetString();
    // Firefox's `menus` API is a superset of Chromium's `contextMenus`.
    if (name == "menus") {
      name = "contextMenus";
    }

    // Chromium's userScripts API only exists in Manifest V3 and is unrelated
    // to Firefox's Manifest V2 one.
    if (std::ranges::contains(kFirefoxOnlyPermissions, name) ||
        (name == "userScripts" && manifest_version < 3)) {
      warnings.push_back(
          base::StrCat({"Permission not supported in Helium: ", name}));
      continue;
    }

    if (!converted.contains(name)) {
      converted.Append(name);
    }
  }
  *permissions = std::move(converted);
}

void AddPermission(base::DictValue& manifest, std::string_view permission) {
  base::ListValue* permissions = manifest.EnsureList("permissions");
  if (!permissions->contains(permission)) {
    permissions->Append(permission);
  }
}

void ConvertContentScripts(base::DictValue& manifest) {
  base::ListValue* content_scripts = manifest.FindList("content_scripts");
  if (!content_scripts) {
    return;
  }

  for (base::Value& entry : *content_scripts) {
    if (!entry.is_dict()) {
      continue;
    }
    base::DictValue& script = entry.GetDict();
    script.Remove("css_origin");
    NormalizePathList(script, "js");
    NormalizePathList(script, "css");

    // Scripts in the page's own world can't use extension APIs in either
    // browser, so they don't get the polyfill.
    const std::string* world = script.FindString("world");
    if (world && *world == "MAIN") {
      continue;
    }

    base::ListValue* js = script.FindList("js");
    if (js && !js->empty()) {
      js->Insert(js->begin(), base::Value(kPolyfillFileName));
    }
  }
}

void ConvertSidebar(base::DictValue& manifest,
                    int manifest_version,
                    std::vector<std::string>& warnings) {
  std::optional<base::Value> sidebar = manifest.Extract("sidebar_action");
  if (!sidebar || !sidebar->is_dict()) {
    return;
  }

  // Chromium's side panel is the closest equivalent, but it only exists in
  // Manifest V3.
  const std::string* panel = sidebar->GetDict().FindString("default_panel");
  if (manifest_version < 3 || !panel) {
    warnings.push_back("Sidebars are only supported in Manifest V3 add-ons.");
    return;
  }
  if (!manifest.contains("side_panel")) {
    manifest.Set("side_panel",
                 base::DictValue().Set("default_path", NormalizePath(*panel)));
    AddPermission(manifest, "sidePanel");
  }
}

void ConvertActions(base::DictValue& manifest, int manifest_version) {
  base::DictValue* commands = manifest.FindDict("commands");
  if (commands) {
    commands->Remove("_execute_sidebar_action");
  }

  if (manifest_version >= 3) {
    // Firefox still supports page actions in Manifest V3; Chromium only has
    // the toolbar action.
    std::optional<base::Value> page_action = manifest.Extract("page_action");
    if (page_action && page_action->is_dict() && !manifest.contains("action")) {
      manifest.Set("action", std::move(*page_action));
      if (commands) {
        std::optional<base::Value> command =
            commands->Extract("_execute_page_action");
        if (command && !commands->contains("_execute_action")) {
          commands->Set("_execute_action", std::move(*command));
        }
      }
    }
  } else if (manifest.contains("browser_action")) {
    // Firefox allows both kinds of action, Chromium only one.
    manifest.Remove("page_action");
  }

  for (const char* key : {"action", "browser_action", "page_action"}) {
    if (base::DictValue* action = manifest.FindDict(key)) {
      ConvertAction(*action);
    }
  }
}

base::expected<void, std::string> ConvertBackground(
    base::DictValue& manifest,
    int manifest_version,
    ManifestConversion& conversion) {
  base::DictValue* background = manifest.FindDict("background");
  if (!background) {
    return base::ok();
  }

  const std::string* type = background->FindString("type");
  const bool is_module = type && *type == "module";

  std::vector<std::string> scripts;
  if (const base::ListValue* list = background->FindList("scripts")) {
    scripts = NormalizedStrings(*list);
  }
  std::string page;
  if (const std::string* value = background->FindString("page")) {
    page = NormalizePath(*value);
  }
  std::string worker;
  if (const std::string* value = background->FindString("service_worker")) {
    worker = NormalizePath(*value);
  }

  if (manifest_version == 2) {
    background->Remove("service_worker");
    background->Remove("type");
    if (scripts.empty()) {
      // A background page gets the polyfill along with every other page.
      return base::ok();
    }

    background->Remove("page");
    if (is_module) {
      // Chromium only supports module scripts from a page in Manifest V2.
      conversion.background_page_scripts = std::move(scripts);
      conversion.background_is_module = true;
      background->Remove("scripts");
      background->Set("page", kBackgroundPageFileName);
    } else {
      scripts.insert(scripts.begin(), kPolyfillFileName);
      background->Set("scripts", ToList(scripts));
    }
    return base::ok();
  }

  // Manifest V3. Firefox runs background scripts in an event page, Chromium
  // only supports a service worker. Cross-browser add-ons often declare both,
  // in which case the worker is the one written for Chromium.
  conversion.background_is_module = is_module;
  conversion.worker_path = kBackgroundWorkerFileName;
  if (!worker.empty()) {
    // importScripts() resolves relative URLs against the worker's location,
    // so the generated worker has to sit next to the original one.
    const size_t slash = worker.rfind('/');
    if (slash != std::string::npos) {
      conversion.worker_path = base::StrCat(
          {std::string_view(worker).substr(0, slash + 1),
           kBackgroundWorkerFileName});
    }
    conversion.worker_scripts.push_back(std::move(worker));
  } else if (!scripts.empty()) {
    conversion.worker_scripts = std::move(scripts);
    conversion.warnings.push_back(
        "Background scripts run in a service worker, without DOM access.");
  } else if (!page.empty()) {
    conversion.worker_scripts_from_page = std::move(page);
    conversion.warnings.push_back(
        "The background page runs as a service worker, without DOM access.");
  } else {
    manifest.Remove("background");
    return base::ok();
  }

  base::DictValue converted;
  converted.Set("service_worker", conversion.worker_path);
  if (is_module) {
    converted.Set("type", "module");
  }
  manifest.Set("background", std::move(converted));
  return base::ok();
}

// Removes what Chromium refuses to load: Mozilla's signature directory and
// top-level names starting with an underscore, which Chromium reserves.
void RemoveReservedEntries(const base::FilePath& dir) {
  std::vector<base::FilePath> reserved;
  base::FileEnumerator entries(
      dir, /*recursive=*/false,
      base::FileEnumerator::FILES | base::FileEnumerator::DIRECTORIES);
  for (base::FilePath path = entries.Next(); !path.empty();
       path = entries.Next()) {
    const std::string name = path.BaseName().AsUTF8Unsafe();
    if (name == "META-INF" || (name.starts_with('_') && name != "_locales")) {
      reserved.push_back(path);
    }
  }
  for (const base::FilePath& path : reserved) {
    base::DeletePathRecursively(path);
  }
}

// Chromium requires default_locale exactly when _locales exists.
void FixDefaultLocale(const base::FilePath& dir, base::DictValue& manifest) {
  const base::FilePath locales = dir.AppendASCII("_locales");
  if (!base::DirectoryExists(locales)) {
    manifest.Remove("default_locale");
    return;
  }

  const std::string* current = manifest.FindString("default_locale");
  if (current && !current->empty() &&
      base::DirectoryExists(
          locales.Append(base::FilePath::FromUTF8Unsafe(*current)))) {
    return;
  }

  std::vector<std::string> names;
  base::FileEnumerator entries(locales, /*recursive=*/false,
                               base::FileEnumerator::DIRECTORIES);
  for (base::FilePath path = entries.Next(); !path.empty();
       path = entries.Next()) {
    names.push_back(path.BaseName().AsUTF8Unsafe());
  }
  std::ranges::sort(names);

  if (names.empty()) {
    manifest.Remove("default_locale");
  } else if (std::ranges::contains(names, "en")) {
    manifest.Set("default_locale", "en");
  } else if (std::ranges::contains(names, "en_US")) {
    manifest.Set("default_locale", "en_US");
  } else {
    manifest.Set("default_locale", names.front());
  }
}

bool InjectIntoHtmlFiles(const base::FilePath& dir) {
  base::FileEnumerator files(dir, /*recursive=*/true,
                             base::FileEnumerator::FILES);
  for (base::FilePath path = files.Next(); !path.empty(); path = files.Next()) {
    if (!path.MatchesExtension(FILE_PATH_LITERAL(".html")) &&
        !path.MatchesExtension(FILE_PATH_LITERAL(".htm"))) {
      continue;
    }
    std::string html;
    if (!base::ReadFileToString(path, &html)) {
      return false;
    }
    if (!base::WriteFile(path, InjectPolyfillIntoHtml(std::move(html)))) {
      return false;
    }
  }
  return true;
}

std::string GenerateBackgroundPage(const std::vector<std::string>& scripts) {
  std::string page = base::StrCat(
      {"<!DOCTYPE html>\n<html>\n<head>\n<script src=\"/", kPolyfillFileName,
       "\"></script>\n"});
  for (const std::string& script : scripts) {
    base::StrAppend(&page, {"<script type=\"module\" src=\"/",
                            base::EscapeForHTML(script), "\"></script>\n"});
  }
  page += "</head>\n</html>\n";
  return page;
}

std::string GenerateBackgroundWorker(const std::vector<std::string>& scripts,
                                     bool is_module) {
  std::vector<std::string> urls;
  urls.push_back(QuoteForScript(base::StrCat({"/", kPolyfillFileName})));
  for (const std::string& script : scripts) {
    urls.push_back(QuoteForScript(base::StrCat({"/", script})));
  }

  std::string worker =
      "// Generated by Helium to run this Firefox add-on's background "
      "scripts.\n";
  if (is_module) {
    for (const std::string& url : urls) {
      base::StrAppend(&worker, {"import ", url, ";\n"});
    }
  } else {
    base::StrAppend(&worker,
                    {"importScripts(", base::JoinString(urls, ", "), ");\n"});
  }
  return worker;
}

// Finds the value of `name` in the lowercased contents of an HTML start tag.
// Returns the position and length of the value within the tag.
std::optional<std::pair<size_t, size_t>> FindAttribute(
    std::string_view lower_tag,
    std::string_view name) {
  size_t pos = 0;
  while ((pos = lower_tag.find(name, pos)) != std::string_view::npos) {
    const size_t name_end = pos + name.size();
    const bool starts_word =
        pos > 0 && base::IsAsciiWhitespace(lower_tag[pos - 1]);
    size_t cursor = name_end;
    while (cursor < lower_tag.size() &&
           base::IsAsciiWhitespace(lower_tag[cursor])) {
      ++cursor;
    }
    if (!starts_word || cursor >= lower_tag.size() ||
        lower_tag[cursor] != '=') {
      pos = name_end;
      continue;
    }

    ++cursor;
    while (cursor < lower_tag.size() &&
           base::IsAsciiWhitespace(lower_tag[cursor])) {
      ++cursor;
    }
    if (cursor >= lower_tag.size()) {
      return std::nullopt;
    }

    const char quote = lower_tag[cursor];
    if (quote == '"' || quote == '\'') {
      const size_t value_start = cursor + 1;
      const size_t value_end = lower_tag.find(quote, value_start);
      if (value_end == std::string_view::npos) {
        return std::nullopt;
      }
      return std::make_pair(value_start, value_end - value_start);
    }

    size_t value_end = cursor;
    while (value_end < lower_tag.size() &&
           !base::IsAsciiWhitespace(lower_tag[value_end])) {
      ++value_end;
    }
    return std::make_pair(cursor, value_end - cursor);
  }
  return std::nullopt;
}

}  // namespace

ManifestConversion::ManifestConversion() = default;
ManifestConversion::ManifestConversion(ManifestConversion&&) = default;
ManifestConversion& ManifestConversion::operator=(ManifestConversion&&) =
    default;
ManifestConversion::~ManifestConversion() = default;

std::string SanitizeVersion(std::string_view version) {
  // Chromium versions are one to four dot-separated integers up to 65535.
  // Firefox also allows forms like "1.0b2" and "2.1.0.0.3".
  std::vector<std::string> parts;
  for (std::string_view part : base::SplitStringPiece(
           version, ".", base::TRIM_WHITESPACE, base::SPLIT_WANT_ALL)) {
    if (parts.size() == 4) {
      break;
    }
    size_t digits = 0;
    while (digits < part.size() && base::IsAsciiDigit(part[digits])) {
      ++digits;
    }
    if (digits == 0) {
      break;
    }
    unsigned value = 0;
    if (!base::StringToUint(part.substr(0, digits), &value) || value > 65535) {
      value = 65535;
    }
    parts.push_back(base::NumberToString(value));
    if (digits != part.size()) {
      break;
    }
  }
  return parts.empty() ? "0" : base::JoinString(parts, ".");
}

std::string InjectPolyfillIntoHtml(std::string html) {
  if (html.find(kPolyfillFileName) != std::string::npos) {
    return html;
  }

  const std::string tag =
      base::StrCat({"<script src=\"/", kPolyfillFileName, "\"></script>"});
  const std::string lower = base::ToLowerASCII(html);

  // Insert right after <head> so the polyfill runs before the page's scripts.
  // Fall back to <html>, then to the doctype, then to the very start.
  size_t insert_at = std::string::npos;
  for (std::string_view element : {"<head", "<html"}) {
    size_t start = lower.find(element);
    while (start != std::string::npos) {
      const size_t after = start + element.size();
      // Skip longer names like <header>.
      if (after >= lower.size() || lower[after] == '>' ||
          base::IsAsciiWhitespace(lower[after])) {
        break;
      }
      start = lower.find(element, after);
    }
    if (start != std::string::npos) {
      const size_t end = lower.find('>', start);
      if (end != std::string::npos) {
        insert_at = end + 1;
        break;
      }
    }
  }
  if (insert_at == std::string::npos) {
    const size_t doctype = lower.find("<!doctype");
    const size_t end = doctype == std::string::npos
                           ? std::string::npos
                           : lower.find('>', doctype);
    insert_at = end == std::string::npos ? 0 : end + 1;
  }

  html.insert(insert_at, tag);
  return html;
}

std::vector<std::string> ExtractScriptSources(std::string_view html,
                                              bool* has_module) {
  std::vector<std::string> sources;
  const std::string lower = base::ToLowerASCII(html);
  size_t pos = 0;
  while ((pos = lower.find("<script", pos)) != std::string::npos) {
    const size_t end = lower.find('>', pos);
    if (end == std::string::npos) {
      break;
    }
    const std::string_view tag = html.substr(pos, end - pos);
    const std::string_view lower_tag =
        std::string_view(lower).substr(pos, end - pos);

    if (auto type = FindAttribute(lower_tag, "type");
        type && lower_tag.substr(type->first, type->second) == "module") {
      *has_module = true;
    }
    if (auto src = FindAttribute(lower_tag, "src")) {
      std::string_view source = base::TrimWhitespaceASCII(
          tag.substr(src->first, src->second), base::TRIM_ALL);
      // Extension pages can't load remote scripts anyway.
      if (!source.empty() && source.find("://") == std::string_view::npos) {
        sources.emplace_back(source);
      }
    }
    pos = end + 1;
  }
  return sources;
}

base::expected<ManifestConversion, std::string> ConvertManifest(
    base::DictValue& manifest) {
  if (manifest.contains("theme")) {
    return base::unexpected("Firefox themes aren't supported.");
  }
  if (manifest.contains("dictionaries") || manifest.contains("langpack_id")) {
    return base::unexpected(
        "Firefox dictionaries and language packs aren't supported.");
  }

  const std::optional<int> manifest_version =
      manifest.FindInt("manifest_version");
  if (manifest_version != 2 && manifest_version != 3) {
    return base::unexpected(
        "This add-on uses a manifest version that Helium doesn't support.");
  }

  const std::string* version = manifest.FindString("version");
  if (!version || version->empty()) {
    return base::unexpected("The add-on's manifest has no version.");
  }

  ManifestConversion conversion;
  conversion.addon_id = GetAddonId(manifest);

  const std::string original_version = *version;
  const std::string sanitized_version = SanitizeVersion(original_version);
  if (sanitized_version != original_version) {
    if (!manifest.contains("version_name")) {
      manifest.Set("version_name", original_version);
    }
    manifest.Set("version", sanitized_version);
  }

  for (std::string_view key : kDroppedManifestKeys) {
    manifest.Remove(key);
  }

  if (base::DictValue* icons = manifest.FindDict("icons")) {
    DropSvgIcons(*icons);
    if (icons->empty()) {
      manifest.Remove("icons");
    }
  }

  if (base::DictValue* options = manifest.FindDict("options_ui")) {
    options->Remove("browser_style");
    NormalizePathString(*options, "page");
  }
  NormalizePathString(manifest, "options_page");

  ConvertPermissions(manifest, "permissions", *manifest_version,
                     conversion.warnings);
  ConvertPermissions(manifest, "optional_permissions", *manifest_version,
                     conversion.warnings);
  ConvertActions(manifest, *manifest_version);
  ConvertSidebar(manifest, *manifest_version, conversion.warnings);
  ConvertContentScripts(manifest);

  base::expected<void, std::string> background =
      ConvertBackground(manifest, *manifest_version, conversion);
  if (!background.has_value()) {
    return base::unexpected(background.error());
  }

  return conversion;
}

base::expected<ManifestConversion, std::string> ConvertExtractedXpi(
    const base::FilePath& dir,
    std::string_view polyfill) {
  const base::FilePath manifest_path = dir.AppendASCII("manifest.json");
  std::string json;
  if (!base::ReadFileToString(manifest_path, &json)) {
    return base::unexpected(
        "This add-on has no manifest.json. Only WebExtension add-ons are "
        "supported, not legacy Firefox add-ons.");
  }

  std::optional<base::DictValue> manifest = base::JSONReader::ReadDict(
      json,
      base::JSON_PARSE_CHROMIUM_EXTENSIONS | base::JSON_ALLOW_TRAILING_COMMAS);
  if (!manifest) {
    return base::unexpected("The add-on's manifest.json isn't valid JSON.");
  }

  base::expected<ManifestConversion, std::string> conversion =
      ConvertManifest(*manifest);
  if (!conversion.has_value()) {
    return conversion;
  }

  RemoveReservedEntries(dir);
  FixDefaultLocale(dir, *manifest);

  // Read the background page's scripts before the polyfill is injected into
  // it, since the generated worker loads the polyfill itself.
  if (!conversion->worker_scripts_from_page.empty()) {
    std::optional<base::FilePath> page_path =
        ResolveInside(dir, conversion->worker_scripts_from_page);
    std::string html;
    if (!page_path || !base::ReadFileToString(*page_path, &html)) {
      return base::unexpected("The add-on's background page is missing.");
    }
    // Script paths in the page are relative to the page, but the generated
    // worker sits at the root.
    const std::string& page = conversion->worker_scripts_from_page;
    const size_t slash = page.rfind('/');
    const std::string_view page_dir =
        slash == std::string::npos ? std::string_view()
                                   : std::string_view(page).substr(0, slash + 1);
    bool has_module = false;
    for (const std::string& source : ExtractScriptSources(html, &has_module)) {
      std::string resolved = source.starts_with('/')
                                 ? NormalizePath(source)
                                 : base::StrCat({page_dir, NormalizePath(source)});
      if (resolved != kPolyfillFileName) {
        conversion->worker_scripts.push_back(std::move(resolved));
      }
    }
    if (has_module) {
      conversion->background_is_module = true;
      manifest->EnsureDict("background")->Set("type", "module");
    }
  }

  if (!base::WriteFile(dir.AppendASCII(kPolyfillFileName), polyfill) ||
      !InjectIntoHtmlFiles(dir)) {
    return base::unexpected(kWriteError);
  }

  if (!conversion->background_page_scripts.empty() &&
      !base::WriteFile(
          dir.AppendASCII(kBackgroundPageFileName),
          GenerateBackgroundPage(conversion->background_page_scripts))) {
    return base::unexpected(kWriteError);
  }

  if (!conversion->worker_path.empty()) {
    std::optional<base::FilePath> worker_path =
        ResolveInside(dir, conversion->worker_path);
    if (!worker_path || !base::CreateDirectory(worker_path->DirName()) ||
        !base::WriteFile(
            *worker_path,
            GenerateBackgroundWorker(conversion->worker_scripts,
                                     conversion->background_is_module))) {
      return base::unexpected(kWriteError);
    }
  }

  std::optional<std::string> output = base::WriteJsonWithOptions(
      *manifest, base::JSONWriter::OPTIONS_PRETTY_PRINT);
  if (!output || !base::WriteFile(manifest_path, *output)) {
    return base::unexpected(kWriteError);
  }

  for (const std::string& warning : conversion->warnings) {
    VLOG(1) << "Firefox add-on " << conversion->addon_id << ": " << warning;
  }
  return conversion;
}

}  // namespace helium::firefox
