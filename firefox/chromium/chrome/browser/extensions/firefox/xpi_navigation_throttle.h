// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_NAVIGATION_THROTTLE_H_
#define CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_NAVIGATION_THROTTLE_H_

#include "content/public/browser/navigation_throttle.h"

class GURL;

namespace helium::firefox {

// Whether `url` is an add-on file on addons.mozilla.org.
bool IsAmoXpiUrl(const GURL& url);

// Installs Firefox add-ons from addons.mozilla.org without going through the
// download manager: navigating to an add-on file is cancelled, and the file is
// fetched in the background and handed to XpiInstaller. Nothing appears in
// the downloads list or the Downloads folder.
class XpiNavigationThrottle : public content::NavigationThrottle {
 public:
  static void MaybeCreateAndAdd(content::NavigationThrottleRegistry& registry);

  explicit XpiNavigationThrottle(content::NavigationThrottleRegistry& registry);
  XpiNavigationThrottle(const XpiNavigationThrottle&) = delete;
  XpiNavigationThrottle& operator=(const XpiNavigationThrottle&) = delete;
  ~XpiNavigationThrottle() override;

  // content::NavigationThrottle:
  ThrottleCheckResult WillStartRequest() override;
  const char* GetNameForLogging() override;
};

}  // namespace helium::firefox

#endif  // CHROME_BROWSER_EXTENSIONS_FIREFOX_XPI_NAVIGATION_THROTTLE_H_
