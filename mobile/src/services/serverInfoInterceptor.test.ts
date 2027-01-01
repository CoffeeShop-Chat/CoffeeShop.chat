// On Android a redirected server address is only noticed through
// ServerInfoAddressInterceptor.kt. Without it nothing fails: the app quietly
// keeps the address that redirects. So pin that it is switched on, and that both
// sides use the same header name.
import {readFileSync} from 'fs';
import {join} from 'path';

const root = join(__dirname, '../..');
const kotlin = (name: string) =>
  readFileSync(join(root, 'android/app/src/main/java/com/coffeeshopmobile', name), 'utf8');

describe('the Android interceptor for server addresses', () => {
  it('is installed before React Native starts', () => {
    expect(kotlin('MainApplication.kt')).toMatch(
      /^\s*ServerInfoAddressInterceptor\.install\(\)\n\s*loadReactNative\(this\)/m,
    );
  });

  it('writes the header that fetchServerInfo reads', () => {
    const header = /const val HEADER = "([^"]+)"/.exec(kotlin('ServerInfoAddressInterceptor.kt'))?.[1];
    expect(header).toBeTruthy();
    expect(readFileSync(join(__dirname, 'serverStore.ts'), 'utf8')).toContain(`headers.get('${header}')`);
  });
});
