// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_INSTALLER_H_
#define CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_INSTALLER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/callback_list.h"
#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/types/expected.h"
#include "extensions/common/extension_id.h"
#include "url/gurl.h"

class ExtensionInstallPrompt;
class Profile;

namespace base {
class SequencedTaskRunner;
}

namespace content {
class BrowserContext;
}

namespace download {
class DownloadItem;
}

namespace extensions {
class CrxInstallError;
class CrxInstaller;
}

namespace helium::firefox {

inline constexpr char kXpiMimeType[] = "application/x-xpinstall";

// Whether `item` is a finished download of a Firefox add-on package.
bool IsXpiDownload(const download::DownloadItem& item);

// Whether Helium should offer to install `item` as an extension. Add-ons from
// addons.mozilla.org are always allowed, since Mozilla reviews and signs
// them. Other sites need the ExtensionInstallSources policy, like off-store
// Chromium extensions do.
bool IsXpiInstallAllowed(Profile* profile, const download::DownloadItem& item);

// Whether the extension `id` was installed from a Firefox add-on.
bool IsFirefoxAddon(content::BrowserContext* context,
                    const extensions::ExtensionId& id);

// Which extensions the toolbar's extensions menu and pinned icons show. Kept
// for the rest of the session, and shared by all windows.
enum class ExtensionKindFilter { kAll, kChrome, kFirefox };

ExtensionKindFilter GetExtensionKindFilter();
void SetExtensionKindFilter(ExtensionKindFilter filter);

// Runs `callback` whenever the filter changes.
[[nodiscard]] base::CallbackListSubscription AddExtensionKindFilterCallback(
    base::RepeatingClosure callback);

// Whether the extension `id` passes the current filter.
bool MatchesExtensionKindFilter(content::BrowserContext* context,
                                const extensions::ExtensionId& id);

// A Firefox add-on converted and packed as a CRX.
struct ConvertedXpi {
  base::FilePath crx_path;
  // The add-on's Gecko ID.
  std::string addon_id;
};

// Installs a Firefox add-on: extracts it in a sandboxed process, converts it
// (see xpi_converter.h), packs it as a CRX signed with a key kept per add-on
// so updates keep the same extension ID, then hands it to CrxInstaller, which
// shows the usual permission prompt.
class XpiInstaller : public base::RefCounted<XpiInstaller> {
 public:
  // Runs with true if the add-on was installed.
  using DoneCallback = base::OnceCallback<void(bool)>;

  static void Start(Profile* profile,
                    std::unique_ptr<ExtensionInstallPrompt> prompt,
                    const base::FilePath& xpi_path,
                    const GURL& download_url,
                    DoneCallback done);

  XpiInstaller(const XpiInstaller&) = delete;
  XpiInstaller& operator=(const XpiInstaller&) = delete;

 private:
  friend class base::RefCounted<XpiInstaller>;

  XpiInstaller(Profile* profile,
               std::unique_ptr<ExtensionInstallPrompt> prompt,
               const base::FilePath& xpi_path,
               const GURL& download_url,
               DoneCallback done);
  ~XpiInstaller();

  void Begin();
  void OnWorkDirCreated(std::optional<base::FilePath> work_dir);
  void OnUnzipped(bool success);
  void OnConverted(base::expected<ConvertedXpi, std::string> converted);
  void OnInstalled(const std::optional<extensions::CrxInstallError>& error);
  void Fail(const std::string& message);
  void Finish(bool success);

  base::WeakPtr<Profile> profile_;
  std::unique_ptr<ExtensionInstallPrompt> prompt_;
  const base::FilePath xpi_path_;
  const GURL download_url_;
  DoneCallback done_;

  // Where the keys that sign converted add-ons are kept.
  const base::FilePath keys_dir_;
  // The script that provides the `browser.*` namespace.
  std::string polyfill_;
  // Temporary directory for the extracted add-on and the packed CRX.
  base::FilePath work_dir_;
  // The add-on's Gecko ID, once converted.
  std::string addon_id_;

  scoped_refptr<base::SequencedTaskRunner> file_task_runner_;
  scoped_refptr<extensions::CrxInstaller> crx_installer_;
};

}  // namespace helium::firefox

#endif  // CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_INSTALLER_H_
