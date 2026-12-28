/** Where to go once signed in. Remembered only for places that can't be found
 *  again from the dashboard: an invitation, or a link shared from another app. */
const KEY = "shortlink:afterLogin";
const KEEP = /^\/(join|dashboard\/links\/new)/;

export function rememberPlace(): void {
  const here = location.pathname + location.search + location.hash;
  if (KEEP.test(here)) sessionStorage.setItem(KEY, here);
}
export const placeAfterLogin = () => sessionStorage.getItem(KEY) ?? "/dashboard";
export const forgetPlace = () => sessionStorage.removeItem(KEY);
