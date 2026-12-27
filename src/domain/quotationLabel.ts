/** "QUO26-00018 V2": a number that already ends with its version ("QUO26-00018-V2") does not say it twice. */
export const quotationLabel = (number: string, versionNo: number): string => `${number.replace(/-V\d+$/i, '')} V${versionNo}`;
