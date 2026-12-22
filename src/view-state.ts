export type ViewState = {
  phase: 'macro' | 'entering' | 'micro' | 'leaving';
  ids: string[];
  revision: number;
  home?: boolean;
};

export type ViewAction =
  | { type: 'focus'; id: string; compare?: boolean }
  | { type: 'close-paper'; id: string }
  | { type: 'overview' }
  | { type: 'arrived'; revision: number }
  | { type: 'reset' };

export const initialView: ViewState = { phase: 'macro', ids: [], revision: 0 };

export function viewReducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'focus': {
      if (state.ids.includes(action.id) && (action.compare || state.ids.length === 1)) return state;
      const ids = action.compare && state.ids.length ? [state.ids[0], action.id] : [action.id];
      return { phase: state.phase === 'micro' && action.compare ? 'micro' : 'entering', ids, revision: state.revision + 1 };
    }
    case 'close-paper': {
      if (!state.ids.includes(action.id)) return state;
      const ids = state.ids.filter((id) => id !== action.id);
      return { phase: ids.length ? 'micro' : 'leaving', ids, revision: state.revision + 1 };
    }
    case 'overview':
      return state.phase === 'macro' || state.phase === 'leaving' ? state :
        { phase: 'leaving', ids: [], revision: state.revision + 1 };
    case 'arrived':
      if (action.revision !== state.revision) return state;
      if (state.phase === 'entering') return { ...state, phase: 'micro' };
      if (state.phase === 'leaving') return { phase: 'macro', ids: [], revision: state.revision };
      return state;
    case 'reset':
      return { phase: 'leaving', ids: [], revision: state.revision + 1, home: true };
  }
}
