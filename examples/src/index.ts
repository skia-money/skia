import { SkiaApiClient } from '@skia-money/sdk';

(async () => {
  const client = new SkiaApiClient({ token: 'YOUR_TOKEN' });
  await client.discovery.getLayerInfo();
})();
