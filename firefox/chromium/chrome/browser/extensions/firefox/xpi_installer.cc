// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "chrome/browser/extensions/firefox/xpi_installer.h"

#include <utility>

#include "base/files/file_util.h"
#include "base/no_destructor.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/extensions/extension_install_prompt.h"
#include "chrome/browser/extensions/extension_management.h"
#include "chrome/browser/extensions/firefox/xpi_converter.h"
#include "chrome/browser/profiles/profile.h"
#include "components/download/public/common/download_item.h"
#include "components/extstore_fixups/resources/grit/extstore_fixups_resources.h"
#include "components/services/unzip/content/unzip_service.h"
#include "components/services/unzip/public/cpp/unzip.h"
#include "components/services/unzip/public/mojom/unzipper.mojom.h"
#include "content/public/browser/browser_thread.h"
#include "crypto/sha2.h"
#include "extensions/browser/crx_installer.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_creator.h"
#include "extensions/browser/install/crx_install_error.h"
#include "extensions/browser/load_error_reporter.h"
#include "extensions/browser/pref_types.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest.h"
#include "ui/base/resource/resource_bundle.h"
#include "url/url_constants.h"

namespace helium::firefox {

namespace {

constexpr char kAmoHost[] = "addons.mozilla.org";
constexpr base::FilePath::CharType kKeysDirName[] =
    FILE_PATH_LITERAL("Helium Firefox Add-on Keys");
constexpr char kUnpackedDirName[] = "unpacked";

// Set on extensions installed from Firefox add-ons, to the add-on's Gecko ID.
constexpr extensions::PrefMap kFirefoxAddonIdPref = {
    "helium_firefox_addon_id", extensions::PrefType::kString,
    extensions::PrefScope::kExtensionSpecific};

std::optional<base::FilePath> CreateWorkDir() {
  base::FilePath dir;
  if (!base::CreateNewTempDirectory(FILE_PATH_LITERAL("helium_xpi"), &dir)) {
    return std::nullopt;
  }
  if (!base::CreateDirectory(dir.AppendASCII(kUnpackedDirName))) {
    base::DeletePathRecursively(dir);
    return std::nullopt;
  }
  return dir;
}

// Blocking. Converts the add-on extracted into `work_dir` and packs it as a
// CRX, returning the CRX's path and the add-on's ID, or a user-facing error.
base::expected<ConvertedXpi, std::string> ConvertAndPack(
    const base::FilePath& work_dir,
    const base::FilePath& keys_dir,
    const std::string& polyfill) {
  const base::FilePath unpacked = work_dir.AppendASCII(kUnpackedDirName);
  base::expected<ManifestConversion, std::string> conversion =
      ConvertExtractedXpi(unpacked, polyfill);
  if (!conversion.has_value()) {
    return base::unexpected(conversion.error());
  }

  // The key decides the extension ID. Reusing it per add-on makes installing
  // a newer version update the existing extension instead of adding another.
  if (!base::CreateDirectory(keys_dir)) {
    return base::unexpected("Helium couldn't store a key for this add-on.");
  }
  const std::string key_name = base::StrCat(
      {base::ToLowerASCII(
           base::HexEncode(crypto::SHA256HashString(conversion->addon_id)))
           .substr(0, 32),
       ".pem"});
  const base::FilePath key_path = keys_dir.AppendASCII(key_name);
  const bool has_key = base::PathExists(key_path);

  const base::FilePath crx_path = work_dir.AppendASCII("converted.crx");
  extensions::ExtensionCreator creator;
  if (!creator.Run(unpacked, crx_path,
                   /*private_key_path=*/has_key ? key_path : base::FilePath(),
                   /*private_key_output_path=*/
                   has_key ? base::FilePath() : key_path,
                   extensions::ExtensionCreator::kOverwriteCRX)) {
    return base::unexpected(base::UTF16ToUTF8(creator.error_message()));
  }
  return ConvertedXpi{crx_path, conversion->addon_id};
}

}  // namespace

bool IsXpiDownload(const download::DownloadItem& item) {
  return item.GetMimeType() == kXpiMimeType ||
         item.GetOriginalMimeType() == kXpiMimeType ||
         item.GetTargetFilePath().MatchesExtension(FILE_PATH_LITERAL(".xpi"));
}

bool IsFirefoxAddon(content::BrowserContext* context,
                    const extensions::ExtensionId& id) {
  std::string addon_id;
  return extensions::ExtensionPrefs::Get(context)->ReadPrefAsString(
             id, kFirefoxAddonIdPref, &addon_id) &&
         !addon_id.empty();
}

namespace {

ExtensionKindFilter g_extension_kind_filter = ExtensionKindFilter::kAll;

base::RepeatingClosureList& ExtensionKindFilterCallbacks() {
  static base::NoDestructor<base::RepeatingClosureList> callbacks;
  return *callbacks;
}

}  // namespace

ExtensionKindFilter GetExtensionKindFilter() {
  return g_extension_kind_filter;
}

void SetExtensionKindFilter(ExtensionKindFilter filter) {
  if (filter == g_extension_kind_filter) {
    return;
  }
  g_extension_kind_filter = filter;
  ExtensionKindFilterCallbacks().Notify();
}

base::CallbackListSubscription AddExtensionKindFilterCallback(
    base::RepeatingClosure callback) {
  return ExtensionKindFilterCallbacks().Add(std::move(callback));
}

bool MatchesExtensionKindFilter(content::BrowserContext* context,
                                const extensions::ExtensionId& id) {
  if (g_extension_kind_filter == ExtensionKindFilter::kAll) {
    return true;
  }
  // Built-in extensions, like Foxium settings, are always shown.
  const extensions::Extension* extension =
      extensions::ExtensionRegistry::Get(context)->GetInstalledExtension(id);
  if (extension &&
      extensions::Manifest::IsComponentLocation(extension->location())) {
    return true;
  }
  return IsFirefoxAddon(context, id) ==
         (g_extension_kind_filter == ExtensionKindFilter::kFirefox);
}

bool IsXpiInstallAllowed(Profile* profile, const download::DownloadItem& item) {
  const std::vector<GURL>& url_chain = item.GetUrlChain();
  if (!url_chain.empty() && url_chain.front().SchemeIs(url::kHttpsScheme) &&
      url_chain.front().host() == kAmoHost) {
    return true;
  }
  return extensions::ExtensionManagementFactory::GetForBrowserContext(profile)
      ->IsOffstoreInstallAllowed(item.GetURL(), item.GetReferrerUrl());
}

// static
void XpiInstaller::Start(Profile* profile,
                         std::unique_ptr<ExtensionInstallPrompt> prompt,
                         const base::FilePath& xpi_path,
                         const GURL& download_url,
                         DoneCallback done) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  scoped_refptr<XpiInstaller> installer =
      base::WrapRefCounted(new XpiInstaller(profile, std::move(prompt),
                                            xpi_path, download_url,
                                            std::move(done)));
  installer->Begin();
}

XpiInstaller::XpiInstaller(Profile* profile,
                           std::unique_ptr<ExtensionInstallPrompt> prompt,
                           const base::FilePath& xpi_path,
                           const GURL& download_url,
                           DoneCallback done)
    : profile_(profile->GetWeakPtr()),
      prompt_(std::move(prompt)),
      xpi_path_(xpi_path),
      download_url_(download_url),
      done_(std::move(done)),
      keys_dir_(profile->GetPath().Append(kKeysDirName)),
      file_task_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::USER_VISIBLE,
           base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN})) {
  // Mozilla's polyfill provides `browser.*`; Helium's additions fill in what
  // Chromium lacks or names differently.
  const ui::ResourceBundle& bundle = ui::ResourceBundle::GetSharedInstance();
  polyfill_ = base::StrCat(
      {bundle.LoadDataResourceString(IDR_EXTSTORE_FIXUPS_BROWSER_POLYFILL_JS),
       "\n",
       bundle.LoadDataResourceString(IDR_EXTSTORE_FIXUPS_FIREFOX_COMPAT_JS)});
}

XpiInstaller::~XpiInstaller() = default;

void XpiInstaller::Begin() {
  file_task_runner_->PostTaskAndReplyWithResult(
      FROM_HERE, base::BindOnce(&CreateWorkDir),
      base::BindOnce(&XpiInstaller::OnWorkDirCreated,
                     scoped_refptr<XpiInstaller>(this)));
}

void XpiInstaller::OnWorkDirCreated(std::optional<base::FilePath> work_dir) {
  if (!work_dir) {
    Fail("Helium couldn't create a temporary folder for it.");
    return;
  }
  work_dir_ = *work_dir;

  // The package comes from the web, so it's extracted in a sandboxed process.
  unzip::Unzip(unzip::LaunchUnzipper(), xpi_path_,
               work_dir_.AppendASCII(kUnpackedDirName),
               unzip::mojom::UnzipOptions::New("auto", ""),
               unzip::AllContents(), base::DoNothing(),
               base::BindOnce(&XpiInstaller::OnUnzipped,
                              scoped_refptr<XpiInstaller>(this)));
}

void XpiInstaller::OnUnzipped(bool success) {
  if (!success) {
    Fail("The file is damaged or isn't a Firefox add-on.");
    return;
  }
  file_task_runner_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&ConvertAndPack, work_dir_, keys_dir_, polyfill_),
      base::BindOnce(&XpiInstaller::OnConverted,
                     scoped_refptr<XpiInstaller>(this)));
}

void XpiInstaller::OnConverted(
    base::expected<ConvertedXpi, std::string> converted) {
  if (!converted.has_value()) {
    Fail(converted.error());
    return;
  }
  addon_id_ = converted->addon_id;

  Profile* profile = profile_.get();
  if (!profile) {
    Finish(false);
    return;
  }
  // Never install without asking.
  if (!prompt_) {
    Fail("There's no window to ask for permission in.");
    return;
  }

  crx_installer_ = extensions::CrxInstaller::Create(profile, std::move(prompt_));
  crx_installer_->set_error_on_unsupported_requirements(true);
  crx_installer_->set_was_triggered_by_user_download();
  crx_installer_->set_download_url(download_url_);
  crx_installer_->set_off_store_install_allow_reason(
      extensions::CrxInstaller::OffStoreInstallAllowedFromSettingsPage);
  crx_installer_->AddInstallerCallback(base::BindOnce(
      &XpiInstaller::OnInstalled, scoped_refptr<XpiInstaller>(this)));
  crx_installer_->InstallCrx(converted->crx_path);
}

void XpiInstaller::OnInstalled(
    const std::optional<extensions::CrxInstallError>& error) {
  // CrxInstaller reports its own errors.
  scoped_refptr<extensions::CrxInstaller> installer = std::move(crx_installer_);
  Profile* profile = profile_.get();
  if (!error && profile && installer->extension()) {
    // Lets the extensions page and menu tell Firefox add-ons apart.
    extensions::ExtensionPrefs::Get(profile)->SetStringPref(
        installer->extension()->id(), kFirefoxAddonIdPref, addon_id_);
  }
  Finish(!error.has_value());
}

void XpiInstaller::Fail(const std::string& message) {
  extensions::LoadErrorReporter::GetInstance()->ReportError(
      base::UTF8ToUTF16(base::StrCat(
          {"Helium couldn't install this Firefox add-on. ", message})),
      /*be_noisy=*/true);
  Finish(false);
}

void XpiInstaller::Finish(bool success) {
  if (!work_dir_.empty()) {
    file_task_runner_->PostTask(
        FROM_HERE, base::GetDeletePathRecursivelyCallback(work_dir_));
  }
  if (done_) {
    std::move(done_).Run(success);
  }
}

}  // namespace helium::firefox
