import { defineBackground } from 'wxt/utils/define-background';
import { SHARED_SMOKE } from '@fav/shared';

export default defineBackground(() => {
  console.log(SHARED_SMOKE);
});
