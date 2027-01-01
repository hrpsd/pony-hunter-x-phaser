// Renders the countryside with the game's own painter: raw RGBA files plus a JSON layout.
#include "CountrysidePainter.h"
#include <cstdio>
#include <string>
#include <thread>
#include <atomic>
using namespace CountrysidePainter;
static void Par(int32_t Count, const std::function<void(int32_t)>& Fn) {
	std::atomic<int32_t> Next{0}; std::vector<std::thread> T;
	int N = std::max(1u, std::thread::hardware_concurrency() / 2);
	for (int i = 0; i < N; ++i) T.emplace_back([&] { for (int32_t I; (I = Next++) < Count;) Fn(I); });
	for (auto& t : T) t.join();
}
static void Save(const std::string& Path, std::vector<uint8_t> P) {
	for (size_t i = 0; i + 3 < P.size(); i += 4) std::swap(P[i], P[i + 2]);
	FILE* F = fopen(Path.c_str(), "wb"); fwrite(P.data(), 1, P.size(), F); fclose(F);
}
int main(int argc, char** argv) {
	const std::string Out = argv[1]; const uint32_t Seed = 1987;
	FILE* J = fopen((Out + "/field.json").c_str(), "w");
	fprintf(J, "{\"seed\":%u,\"layers\":[", Seed);
	const int N = (int)ELayer::Count;
	std::vector<std::vector<uint8_t>> L(N);
	Par(N, [&](int32_t I) { PaintLayer((ELayer)I, Seed, L[I]); });
	for (int I = 0; I < N; ++I) {
		const FLayerSpec S = GetLayerSpec((ELayer)I);
		Save(Out + "/" + GetLayerName((ELayer)I) + ".rgba", L[I]);
		fprintf(J, "%s{\"name\":\"%s\",\"w\":%d,\"h\":%d,\"tpu\":%g,\"topZ\":%g,\"leftX\":%g,\"tile\":%d,\"up\":%d,\"down\":%d}", I ? "," : "", GetLayerName((ELayer)I), S.Width, S.Height, S.TexelsPerUnit, S.TopZ, S.LeftX, S.bTileX, S.bExtendUp, S.bExtendDown);
	}
	FFieldArt A; PaintField(Seed, Par, A);
	fprintf(J, "],\"pageWidth\":%d,\"pageHeights\":[", A.PageWidth);
	for (size_t I = 0; I < A.Pages.size(); ++I) { fprintf(J, "%s%d", I ? "," : "", A.PageHeights[I]); Save(Out + "/page" + std::to_string(I) + ".rgba", A.Pages[I]); }
	fprintf(J, "],\"sprites\":[");
	for (size_t I = 0; I < A.Sprites.size(); ++I) { auto& S = A.Sprites[I]; fprintf(J, "%s[%d,%d,%d,%d,%d,%.4g,%.4g]", I ? "," : "", S.Page, S.X, S.Y, S.W, S.H, S.FootX, S.FootY); }
	fprintf(J, "],\"items\":[");
	for (size_t I = 0; I < A.Items.size(); ++I) { auto& T = A.Items[I]; fprintf(J, "%s[%d,%.6g,%.6g,%.6g,%d,%d]", I ? "," : "", T.Sprite, T.X, T.BaseZ, T.UnitsPerTexel, T.bFlip, T.bFlat); }
	fprintf(J, "]}"); fclose(J);
	printf("pages %zu sprites %zu items %zu\n", A.Pages.size(), A.Sprites.size(), A.Items.size());
}
