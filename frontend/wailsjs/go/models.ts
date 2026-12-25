export namespace aicover {
	
	export class OptimizeRequest {
	    article: string;
	    prompt: string;
	    useLlm: boolean;
	
	    static createFrom(source: any = {}) {
	        return new OptimizeRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.article = source["article"];
	        this.prompt = source["prompt"];
	        this.useLlm = source["useLlm"];
	    }
	}
	export class OptimizeResult {
	    text: string;
	
	    static createFrom(source: any = {}) {
	        return new OptimizeResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.text = source["text"];
	    }
	}
	export class Request {
	    article: string;
	    coverId: string;
	    width: number;
	    height: number;
	    format: string;
	    mode?: string;
	    title?: string;
	    author?: string;
	    style?: string;
	    body?: string;
	    pageProgress?: string;
	
	    static createFrom(source: any = {}) {
	        return new Request(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.article = source["article"];
	        this.coverId = source["coverId"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.format = source["format"];
	        this.mode = source["mode"];
	        this.title = source["title"];
	        this.author = source["author"];
	        this.style = source["style"];
	        this.body = source["body"];
	        this.pageProgress = source["pageProgress"];
	    }
	}
	export class Result {
	    path: string;
	    prompt: string;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.prompt = source["prompt"];
	    }
	}

}

export namespace fonts {
	
	export class Entry {
	    family: string;
	    path: string;
	    source: string;
	    hasCJK: boolean;
	    verified: boolean;
	    bytes: number;
	
	    static createFrom(source: any = {}) {
	        return new Entry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.family = source["family"];
	        this.path = source["path"];
	        this.source = source["source"];
	        this.hasCJK = source["hasCJK"];
	        this.verified = source["verified"];
	        this.bytes = source["bytes"];
	    }
	}

}

export namespace fsutil {
	
	export class ZipEntry {
	    name: string;
	    data: string;
	
	    static createFrom(source: any = {}) {
	        return new ZipEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.data = source["data"];
	    }
	}

}

export namespace historydb {
	
	export class HistorySummary {
	    id: string;
	    ts: number;
	    groupKey: string;
	    sourceHash: string;
	    form: string;
	    style: string;
	    book: string;
	    channel: string;
	    title: string;
	    pages: number;
	    sizeLabel: string;
	    itemCount: number;
	    outDir: string;
	
	    static createFrom(source: any = {}) {
	        return new HistorySummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.ts = source["ts"];
	        this.groupKey = source["groupKey"];
	        this.sourceHash = source["sourceHash"];
	        this.form = source["form"];
	        this.style = source["style"];
	        this.book = source["book"];
	        this.channel = source["channel"];
	        this.title = source["title"];
	        this.pages = source["pages"];
	        this.sizeLabel = source["sizeLabel"];
	        this.itemCount = source["itemCount"];
	        this.outDir = source["outDir"];
	    }
	}
	export class HistoryGroupPage {
	    items: HistorySummary[];
	    cursor: string;
	    hasMore: boolean;
	
	    static createFrom(source: any = {}) {
	        return new HistoryGroupPage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.items = this.convertValues(source["items"], HistorySummary);
	        this.cursor = source["cursor"];
	        this.hasMore = source["hasMore"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace imageinfo {
	
	export class Info {
	    path: string;
	    name: string;
	    width: number;
	    height: number;
	    aspect: string;
	    format: string;
	    bytes: number;
	    mime: string;
	
	    static createFrom(source: any = {}) {
	        return new Info(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.name = source["name"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.aspect = source["aspect"];
	        this.format = source["format"];
	        this.bytes = source["bytes"];
	        this.mime = source["mime"];
	    }
	}

}

export namespace pyexec {
	
	export class Result {
	    ok: boolean;
	    data: number[];
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.data = source["data"];
	        this.error = source["error"];
	    }
	}
	export class Status {
	    available: boolean;
	    python: string;
	    version: string;
	    scriptDir: string;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.available = source["available"];
	        this.python = source["python"];
	        this.version = source["version"];
	        this.scriptDir = source["scriptDir"];
	        this.message = source["message"];
	    }
	}

}

