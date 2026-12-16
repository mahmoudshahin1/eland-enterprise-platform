import React from 'react';

/** Item 16: the requested parameters as a definition list (request page Summary and the workbench). */
export const RequestedParametersList: React.FC<{ params: Array<[string, string]>; description?: string | null }> = ({ params, description }) =>
  params.length === 0 ? (
    <p className="eq-muted">The request carries only a description: {description || 'none given'}</p>
  ) : (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[14px]">
      {params.map(([k, v], i) => (
        <React.Fragment key={`${k}-${i}`}>
          <dt className="text-[#3373b5]">{k}</dt>
          <dd className="m-0 break-words">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
