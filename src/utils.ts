
export enum MediaKind {
	Image = 1,
	Video,
	Audio
}

export function getMediaKindForMime(mime: string): MediaKind | undefined {
	const root = mime.toLowerCase().split('/').at(0);
	switch (root) {
		case 'image': return MediaKind.Image;
		case 'video': return MediaKind.Video;
		case 'audio': return MediaKind.Audio;
		default: return undefined;
	}
}
