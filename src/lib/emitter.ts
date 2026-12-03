export class Emitter<T> {
	#value: T;
	readonly #subs = new Set<(v: T) => void>();

	constructor(initial: T) {
		this.#value = initial;
	}

	get value(): T {
		return this.#value;
	}

	emit(v: T): void {
		this.#value = v;
		for (const fn of [...this.#subs]) fn(v);
	}

	subscribe(fn: (v: T) => void): () => void {
		this.#subs.add(fn);
		return () => {
			this.#subs.delete(fn);
		};
	}
}
