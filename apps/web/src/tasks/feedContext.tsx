import { createContext, useContext } from 'react';
import type { TaskFeed } from './taskFeed';

/** Feed de atividade das tarefas, mantido pelo layout a partir do tempo real (R5). */
export const TaskFeedContext = createContext<TaskFeed>({});
export const useTaskFeed = () => useContext(TaskFeedContext);
