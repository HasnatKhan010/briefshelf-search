"""Optional offline all-MiniLM-L6-v2. Only the explicit setup command uses HTTP."""
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

import numpy as np

MODEL = "sentence-transformers/all-MiniLM-L6-v2"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
ROOT = Path(__file__).resolve().parent / "data" / "minilm"
FILES = {
    "tokenizer.json": "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037",
    "onnx/model.onnx": "6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452",
}


def valid(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == digest


def prepare(directory=ROOT, download=False):
    for name, digest in FILES.items():
        path = directory / Path(name).name
        if valid(path, digest):
            continue
        if not download:
            raise RuntimeError(f"Missing or invalid {path.name}. Run python sentence_encoder.py first.")
        directory.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}"
        with NamedTemporaryFile(dir=directory, delete=False) as tmp:
            pending = Path(tmp.name)
        try:
            with urlopen(url, timeout=180) as response, pending.open("wb") as out:
                while block := response.read(1024 * 1024):
                    out.write(block)
            if not valid(pending, digest):
                raise RuntimeError(f"Checksum failed for {name}")
            pending.replace(path)
        finally:
            pending.unlink(missing_ok=True)


class SentenceEncoder:
    version = f"{MODEL}@{REVISION}:onnx-mean256-v1"
    dim = 384

    def __init__(self, directory=ROOT):
        prepare(directory)
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.no_padding()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = ort.InferenceSession(str(directory / "model.onnx"), options,
                                            providers=["CPUExecutionProvider"])

    def encode(self, text):
        encoded = self.tokenizer.encode(text)
        fields = {"input_ids": encoded.ids, "attention_mask": encoded.attention_mask,
                  "token_type_ids": encoded.type_ids}
        inputs = {item.name: np.asarray([fields[item.name]], dtype=np.int64)
                  for item in self.session.get_inputs()}
        hidden = self.session.run(None, inputs)[0][0]
        vector = hidden[np.asarray(encoded.attention_mask, dtype=bool)].mean(axis=0)
        norm = np.linalg.norm(vector)
        if vector.shape != (self.dim,) or not np.isfinite(norm) or not norm:
            raise ValueError("Invalid sentence embedding")
        return (vector / norm).astype(np.float32)


if __name__ == "__main__":
    prepare(download=True)
    print("Verified", SentenceEncoder.version)
