// Browser download adapter: URL.createObjectURL + anchor click (AD-9, B-R7).
// The ONLY place in the app that performs URL.createObjectURL / anchor-click downloads.
// Pure filename builder (buildFilename) lives in src/utils/download.ts.
export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a   = document.createElement('a');
  a.href          = url;
  a.download      = filename;
  a.style.display = 'none';
  // Must be in the DOM before click — detached anchor click silently fails in Firefox.
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
