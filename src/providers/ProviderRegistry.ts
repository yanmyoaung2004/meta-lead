import type { SocialMediaProvider, PlatformType } from "./SocialMediaProvider";

export class ProviderRegistry {
  private static providers = new Map<PlatformType, SocialMediaProvider>();

  static register(provider: SocialMediaProvider): void {
    if (this.providers.has(provider.platform)) {
      return;
    }
    this.providers.set(provider.platform, provider);
  }

  static getProvider(platform: PlatformType): SocialMediaProvider {
    const provider = this.providers.get(platform);
    if (!provider) {
      throw new Error(`No provider registered for platform "${platform}"`);
    }
    return provider;
  }

  static getAllProviders(): SocialMediaProvider[] {
    return Array.from(this.providers.values());
  }

  static getSupportedPlatforms(): PlatformType[] {
    return Array.from(this.providers.keys());
  }

  static isRegistered(platform: PlatformType): boolean {
    return this.providers.has(platform);
  }
}
