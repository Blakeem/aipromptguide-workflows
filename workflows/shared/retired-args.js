for (const [name, replacement] of Object.entries(RETIRED_ARGS)) {
  if (A[name] !== undefined) {
    throw new Error(`Retired arg: args.${name} is retired, since ${replacement}. Drop it and relaunch. Got ${name} ${JSON.stringify(A[name])}.`);
  }
}
