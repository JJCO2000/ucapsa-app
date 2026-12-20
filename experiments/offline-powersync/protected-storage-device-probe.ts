// Native Android preview implementation is resolved by Metro. Browser is inert.
export async function runPreviewProtectedStorageProbe(): Promise<void> {}

export function isPreviewProtectedStorageProbeEnabled(): boolean { return false; }
