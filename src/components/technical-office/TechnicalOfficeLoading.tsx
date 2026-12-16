import React from 'react';
import { LoadingState } from '../ui/LoadingState';

/** Item 16: the one loading card of the Technical Office screens; it is the shared LoadingState (item 10.5). */
export const TechnicalOfficeLoading: React.FC<{ text: string }> = ({ text }) => <LoadingState text={text} />;
