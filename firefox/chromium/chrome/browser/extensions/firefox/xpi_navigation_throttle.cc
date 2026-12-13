// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "chrome/browser/extensions/firefox/xpi_navigation_throttle.h"

#include <memory>
#include <utility>

#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/extensions/extension_install_prompt.h"
#include "chrome/browser/extensions/firefox/xpi_installer.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/load_error_reporter.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace helium::firefox {

namespace {

constexpr char kAmoHost[] = "addons.mozilla.org";

// Add-ons are small; this only guards against a runaway response.
constexpr int64_t kMaxXpiSize = 256 * 1024 * 1024;

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("helium_firefox_addon_fetch", R"(
        semantics {
          sender: "Helium Firefox add-on support"
          description:
            "Downloads a Firefox add-on from addons.mozilla.org so that it can "
            "be converted and installed as an extension."
          trigger:
            "The user clicks the button to add a Firefox add-on to Helium on "
            "addons.mozilla.org."
          data: "None, apart from the add-on's address."
          destination: OTHER
          destination_other: "addons.mozilla.org"
        }
        policy {
          cookies_allowed: NO
          setting:
            "This request is only made when the user asks to add a Firefox "
            "add-on."
          policy_exception_justification: "Not implemented."
        })");

void DeleteFileInBackground(const base::FilePath& path) {
  base::ThreadPool::PostTask(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::GetDeleteFileCallback(path));
}

void OnXpiFetched(std::unique_ptr<network::SimpleURLLoader> loader,
                  base::WeakPtr<Profile> profile,
                  base::WeakPtr<content::WebContents> web_contents,
                  const GURL& url,
                  base::FilePath path) {
  if (path.empty()) {
    extensions::LoadErrorReporter::GetInstance()->ReportError(
        u"Helium couldn't download this Firefox add-on. Check your "
        u"connection and try again.",
        /*be_noisy=*/true);
    return;
  }
  if (!profile || !web_contents) {
    DeleteFileInBackground(path);
    return;
  }

  XpiInstaller::Start(
      profile.get(),
      std::make_unique<ExtensionInstallPrompt>(
          web_contents.get(),
          std::make_unique<extensions::InstallPromptData>(
              extensions::InstallPromptData::UNSET_PROMPT_TYPE)),
      path, url,
      base::BindOnce([](const base::FilePath& path,
                        bool) { DeleteFileInBackground(path); },
                     path));
}

void FetchAndInstallXpi(content::WebContents* web_contents, const GURL& url) {
  Profile* profile =
      Profile::FromBrowserContext(web_contents->GetBrowserContext());

  auto request = std::make_unique<network::ResourceRequest>();
  request->url = url;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;

  std::unique_ptr<network::SimpleURLLoader> loader =
      network::SimpleURLLoader::Create(std::move(request), kTrafficAnnotation);
  network::SimpleURLLoader* raw_loader = loader.get();
  raw_loader->DownloadToTempFile(
      profile->GetDefaultStoragePartition()
          ->GetURLLoaderFactoryForBrowserProcess()
          .get(),
      base::BindOnce(&OnXpiFetched, std::move(loader), profile->GetWeakPtr(),
                     web_contents->GetWeakPtr(), url),
      kMaxXpiSize);
}

}  // namespace

bool IsAmoXpiUrl(const GURL& url) {
  return url.SchemeIs(url::kHttpsScheme) && url.host() == kAmoHost &&
         url.path().find("/downloads/") != std::string::npos &&
         base::EndsWith(url.path(), ".xpi",
                        base::CompareCase::INSENSITIVE_ASCII);
}

// static
void XpiNavigationThrottle::MaybeCreateAndAdd(
    content::NavigationThrottleRegistry& registry) {
  content::NavigationHandle& handle = registry.GetNavigationHandle();
  if (!handle.IsInPrimaryMainFrame() || !IsAmoXpiUrl(handle.GetURL())) {
    return;
  }
  // Off-the-record profiles don't install extensions; let the file download.
  if (Profile::FromBrowserContext(handle.GetWebContents()->GetBrowserContext())
          ->IsOffTheRecord()) {
    return;
  }
  registry.AddThrottle(std::make_unique<XpiNavigationThrottle>(registry));
}

XpiNavigationThrottle::XpiNavigationThrottle(
    content::NavigationThrottleRegistry& registry)
    : content::NavigationThrottle(registry) {}

XpiNavigationThrottle::~XpiNavigationThrottle() = default;

content::NavigationThrottle::ThrottleCheckResult
XpiNavigationThrottle::WillStartRequest() {
  // The page stays where it is; the add-on is installed in the background,
  // and the usual permission prompt appears once it's converted.
  FetchAndInstallXpi(navigation_handle()->GetWebContents(),
                     navigation_handle()->GetURL());
  return CANCEL_AND_IGNORE;
}

const char* XpiNavigationThrottle::GetNameForLogging() {
  return "XpiNavigationThrottle";
}

}  // namespace helium::firefox
