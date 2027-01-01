// On Android a redirected server address is only noticed through
// ServerInfoAddressInterceptor.kt. Without it nothing fails: the app quietly
// keeps the address that redirects. So pin that it is switched on, and that both
// sides use the same header name.
describe('the Android interceptor for server addresses', () => {
  const fs = require('fs');
  const path = require('path');
  const here = path.dirname(expect.getState().testPath as string);
  const kotlin = (name: string): string =>
    fs.readFileSync(
      path.join(here, '..', '..', 'android', 'app', 'src', 'main', 'java', 'com', 'coffeeshopmobile', name),
      'utf8',
    );

  it('is installed before React Native starts', () => {
    expect(kotlin('MainApplication.kt')).toMatch(
      /^\s*ServerInfoAddressInterceptor\.install\(\)\n\s*loadReactNative\(this\)/m,
    );
  });

  it('writes the header that fetchServerInfo reads', () => {
    const header = /const val HEADER = "([^"]+)"/.exec(kotlin('ServerInfoAddressInterceptor.kt'))?.[1];
    expect(header).toBeTruthy();
    expect(fs.readFileSync(path.join(here, 'serverStore.ts'), 'utf8')).toContain(`headers.get('${header}')`);
  });
});
