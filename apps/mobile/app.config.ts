import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * `apiUrl` is baked into the binary, so a release built with localhost ships a
 * dead app. Take it from the build environment and refuse to build a production
 * bundle that still points at a dev host.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.QISSO_API_URL ?? process.env.EXPO_PUBLIC_API_URL;
  const isProductionBuild = process.env.EAS_BUILD_PROFILE === 'production';
  const isLocal = !apiUrl || /localhost|127\.0\.0\.1|10\.0\.2\.2/.test(apiUrl);

  if (isProductionBuild && isLocal) {
    throw new Error(
      'Set QISSO_API_URL to the public API origin before a production build (got ' +
        `${apiUrl ?? 'nothing'}).`,
    );
  }

  return {
    ...config,
    extra: { ...config.extra, apiUrl: apiUrl ?? 'http://localhost:4000' },
  } as ExpoConfig;
};
