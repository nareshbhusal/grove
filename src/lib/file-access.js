// Firefox 153 and later keep an extension off file:// pages until the person turns on "Access local files on your
// computer" for it in about:addons. An extension cannot ask for that itself, so all Grove can do is say so.
// (Before 153 isAllowedFileSchemeAccess() answered false whatever was so, hence the version check.)

export const LOCAL_FILES_HOW = "about:addons → Grove → Permissions → “Access local files on your computer”";

export async function localFilesBlocked(api) {
  try {
    const { version } = await api.runtime.getBrowserInfo();
    return parseInt(version, 10) >= 153 && !(await api.extension.isAllowedFileSchemeAccess());
  } catch {
    return false;
  }
}
