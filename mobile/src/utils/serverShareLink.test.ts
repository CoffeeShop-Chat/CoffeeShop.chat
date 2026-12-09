import {parseDeepLink} from './parseDeepLink';
import {normalizeServerAddress} from './serverAddress';

// The share link is `coffeeshop://server/<host>`. Three things have to agree for
// it to work: both platforms must hand the link to the app, the parser must
// recognise it, and what it carries must be an address the app accepts.
describe('share link: coffeeshop://server/<host>', () => {
  const fs = require('fs');
  const path = require('path');
  const mobileRoot = path.join(path.dirname(expect.getState().testPath as string), '..', '..');

  it('Android hands coffeeshop://server links to the app', () => {
    const manifest: string = fs.readFileSync(
      path.join(mobileRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('<data android:scheme="coffeeshop" android:host="server" />');
  });

  it('iOS registers the coffeeshop scheme (any host)', () => {
    const plist: string = fs.readFileSync(
      path.join(mobileRoot, 'ios', 'CoffeeShopMobile', 'Info.plist'),
      'utf8',
    );
    expect(plist).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>coffeeshop<\/string>/);
  });

  it('what the parser hands over is what the address field accepts', () => {
    const data = parseDeepLink('coffeeshop://server/Chat.Example.org:8443');
    expect(data.type).toBe('server');
    expect(normalizeServerAddress(data.address!)).toEqual({ok: true, url: 'https://chat.example.org:8443'});
  });
});
