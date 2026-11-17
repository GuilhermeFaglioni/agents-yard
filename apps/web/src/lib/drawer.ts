/** A gaveta fechada no mobile não pode receber foco (Tab); no desktop ela é fixa. */
export const drawerInert = (isMobile: boolean, open: boolean) =>
  isMobile && !open;

export const MOBILE_QUERY = '(max-width: 767px)';
