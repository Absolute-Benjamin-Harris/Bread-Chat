import { isAllowedHostNavigation } from './navGuard';

describe('isAllowedHostNavigation', () => {
  it('allows the inline host origin and its paths', () => {
    expect(isAllowedHostNavigation('https://localhost')).toBe(true);
    expect(isAllowedHostNavigation('https://localhost/')).toBe(true);
    expect(isAllowedHostNavigation('https://localhost/anything')).toBe(true);
    expect(isAllowedHostNavigation('about:blank')).toBe(true);
  });

  it('blocks external and look-alike navigation', () => {
    expect(isAllowedHostNavigation('https://evil.com')).toBe(false);
    expect(isAllowedHostNavigation('https://homeserver.example.com')).toBe(false);
    expect(isAllowedHostNavigation('https://localhost.evil.com/')).toBe(false);
    expect(isAllowedHostNavigation('http://localhost/')).toBe(false); // wrong scheme
    expect(isAllowedHostNavigation('data:text/html,<script>1</script>')).toBe(false);
    expect(isAllowedHostNavigation('file:///etc/passwd')).toBe(false);
  });
});
