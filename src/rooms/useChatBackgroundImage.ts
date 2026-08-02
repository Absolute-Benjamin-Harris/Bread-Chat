import { MatrixBridge } from '../bridge/MatrixBridge';
import { chatBackgroundImageRef } from '../theme';
import { useAvatarUri } from '../profile/avatarCache';

// Resolve a chat background value to a displayable image URI, or null when it isn't
// an `image:` background (or the photo is still loading). An mxc:// ref is fetched +
// cached via the shared media resolver (backgrounds are plain uploads, like avatars);
// a local file/http uri (the preview before upload) is used as-is.
export function useChatBackgroundImage(bridge: MatrixBridge, value: string): string | null {
  const ref = chatBackgroundImageRef(value);
  const isMxc = !!ref && ref.startsWith('mxc://');
  // Hook is called unconditionally; it no-ops (returns null) for a null mxc.
  const resolved = useAvatarUri(bridge, isMxc ? ref : null);
  if (!ref) return null;
  return isMxc ? resolved : ref;
}
