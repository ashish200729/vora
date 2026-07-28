export function assertDockerFallbackAllowed(nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') {
    throw new Error(
      'Docker is unavailable. Production runner startup refuses the lower-isolation local-process fallback.',
    );
  }
}
