// Общий тип вкладки «Разбор смены»: разбор сервера + пересчитанные на клиенте
// минуты по категориям (обновляются после решения мастера и вердиктов нейросети).

import type { ShiftAnalysis } from '@/lib/oee/types';

export interface ShiftAnalysisWithCategories extends ShiftAnalysis {
  categoryMinutes: Record<string, number>;
}
