import React from 'react';
import noop from 'lodash/noop';

export type Context = {
    // Keeps the layer shown until the returned release is called. Counted, so one consumer releasing
    // cannot hide the layer while another still holds it, unlike setIsForced.
    holdShown: () => () => void;
    // While editing, the cursor leaving the layer keeps focus in the field, so the layer stays shown
    setIsEditing: (isEditing: boolean) => void;
    setIsForced: (isForced: boolean) => void;
};

export default React.createContext<Context>({
    holdShown: () => noop,
    setIsEditing: noop,
    setIsForced: noop,
});
