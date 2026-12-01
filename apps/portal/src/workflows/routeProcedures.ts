/** A procedure may recur later in the route. Only consecutive steps form a group. */
export function routeProcedures<T extends {step_settings:{procedure?:string|null}}>(steps:readonly T[]):T[][] {
  const groups:T[][]=[];
  for(const step of steps){
    const previous=groups.at(-1);
    if(previous&&(previous[0].step_settings.procedure??"")===(step.step_settings.procedure??""))previous.push(step);
    else groups.push([step]);
  }
  return groups;
}
