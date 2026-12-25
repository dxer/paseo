import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { createAudioEngine } from "@/audio";
import type { AudioEngine } from "@/audio";
import { pluginAudioOutput } from "@/plugins/audio-output";

const AudioEngineContext = createContext<AudioEngine | null>(null);

export function useAudioEngineOptional(): AudioEngine | null {
  return useContext(AudioEngineContext);
}

interface AudioProviderProps {
  children: ReactNode;
}

/**
 * Playback-only audio engine. Plugin `playAudio` and non-voice `audio_output`
 * messages play through this engine; capture callbacks are no-ops because
 * dictation and realtime voice capture are gone.
 */
export function AudioProvider({ children }: AudioProviderProps) {
  const engineRef = useRef<AudioEngine | null>(null);

  if (!engineRef.current) {
    engineRef.current = createAudioEngine({
      onCaptureData: () => {},
      onVolumeLevel: () => {},
    });
  }

  const engine = engineRef.current;

  useEffect(() => pluginAudioOutput.attach(engine), [engine]);

  useEffect(() => {
    return () => {
      void engine.destroy().catch((error) => {
        console.error("[AudioProvider] Failed to destroy audio engine", error);
      });
    };
  }, [engine]);

  return <AudioEngineContext.Provider value={engine}>{children}</AudioEngineContext.Provider>;
}
