import {actionsDialogStyle} from './userActionsDialog';

// The dialog used to size itself to its content (`alignSelf: 'center'` with a
// `maxWidth`). On a phone that came out narrow and far too tall, with Cancel
// floating in the empty space (reported 2026-12-25). It now has a definite
// width: the library's own on a phone, a fixed 400 on anything wider.
describe('actionsDialogStyle', () => {
  it('leaves a phone to the library default, which fills the width', () => {
    expect(actionsDialogStyle(360)).toBeUndefined();
    expect(actionsDialogStyle(430)).toBeUndefined();
    expect(actionsDialogStyle(452)).toBeUndefined();
  });

  it('gives a wide screen a fixed, centred 400', () => {
    expect(actionsDialogStyle(453)).toEqual({width: 400, alignSelf: 'center'});
    expect(actionsDialogStyle(1024)).toEqual({width: 400, alignSelf: 'center'});
  });

  it('never sizes the dialog to its content', () => {
    for (const width of [320, 360, 600, 1024]) {
      const style = actionsDialogStyle(width);
      // Centring without a definite width is what made it shrink and stretch.
      expect(style === undefined || typeof style.width === 'number').toBe(true);
      expect(style && 'maxWidth' in style).toBeFalsy();
    }
  });
});
