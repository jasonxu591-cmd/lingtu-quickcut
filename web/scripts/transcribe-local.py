"""Local-only ASR helper. Model weights are downloaded; source audio is not uploaded."""
import json
import sys
from pathlib import Path
from faster_whisper import WhisperModel

audio = sys.argv[1]
output = Path(sys.argv[2])
model_name = sys.argv[3] if len(sys.argv) > 3 else "base"
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=6,
                     download_root=str(Path(__file__).resolve().parents[1] / ".tools" / "models"))
segments, info = model.transcribe(audio, language="zh", beam_size=5, word_timestamps=True,
    vad_filter=True, initial_prompt="简体中文。WorkBuddy，工作流，简历优化，上传简历，生成 PDF。")
rows = []
for segment in segments:
    row = {"start": segment.start, "end": segment.end, "text": segment.text,
           "words": [{"start": w.start, "end": w.end, "word": w.word} for w in segment.words or []]}
    rows.append(row)
    print(f"{segment.start:.2f} - {segment.end:.2f} {segment.text}", flush=True)
output.write_text(json.dumps({"language": info.language, "segments": rows}, ensure_ascii=False, indent=2))
